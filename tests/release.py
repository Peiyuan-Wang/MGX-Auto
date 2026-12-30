"""Verify published archives without launching a server or accessing a user profile."""
from hashlib import file_digest
import json
import os
from pathlib import Path
import stat
import struct
import subprocess
import sys
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from package import (CHECKSUMS, LAUNCH, NODE, OFFLINE, OUT, ROOT, archive_name,
                     check_content, file_hash, runtime_archive, text_file)


def verify_runtime(bundle, source, label):
    for name in ['runtime/LICENSE', 'runtime/manifest.json']:
        assert bundle.read(name) == source.read(name)
    manifest = json.loads(bundle.read('runtime/manifest.json'))
    assert manifest['product'] == 'Node.js' and manifest['version'] == 'v26.15.1'
    expected = ({'win-x64', 'win-arm64'} if label == 'Windows'
                else {'darwin-arm64', 'darwin-x64'})
    assert len(manifest['binaries']) == 2
    assert {v['target'] for v in manifest['binaries']} == expected
    for item in manifest['binaries']:
        target, path = item['target'], item['path']
        assert path == 'runtime/' + target + ('/node.exe' if label == 'Windows' else '/node')
        with bundle.open(path) as stream:
            assert file_digest(stream, 'sha256').hexdigest() == item['sha256']
        with bundle.open(path) as stream:
            header = stream.read(4096)
        if label == 'Windows':
            assert header[:2] == b'MZ'
            offset, = struct.unpack_from('<I', header, 0x3c)
            assert header[offset:offset + 4] == b'PE\x00\x00'
            machine, = struct.unpack_from('<H', header, offset + 4)
            assert machine == {'win-x64': 0x8664, 'win-arm64': 0xaa64}[target]
        else:
            magic, cpu, _, filetype = struct.unpack_from('<IIII', header)
            assert magic == 0xfeedfacf and filetype == 2
            assert cpu == {'darwin-x64': 0x01000007, 'darwin-arm64': 0x0100000c}[target]


def verify_launcher(z, label):
    name = LAUNCH[label]
    cmd = z.read(name)
    assert OFFLINE.encode() in cmd and b'--no-global-search-paths' in cmd
    assert cmd == (ROOT / 'portable/launchers' / name).read_bytes()
    if label == 'Windows':
        assert b'\n' not in cmd.replace(b'\r\n', b'')
        assert b'NODE_TLS_REJECT_UNAUTHORIZED=0' not in cmd
        assert all(flag in cmd for flag in (b'--use-system-ca', b'--windows-network',
               b'setlocal', b'NODE_USE_ENV_PROXY=', b'set "NODE_PATH="', b'set "NODE_OPTIONS="',
               rb'%~dp0runtime\win-%arch%\node.exe'))
        assert z.read('00-登录检查.txt') == text_file('guide-login.txt')
    else:
        assert cmd.startswith(b'#!/bin/sh\n') and b'\r' not in cmd
        assert b'$PWD/runtime/$os-$arch/node' in cmd
        if os.name == 'posix':
            subprocess.run(['/bin/sh', '-n'], input=cmd, check=True)


def verify(label, path):
    with ZipFile(path) as z, ZipFile(runtime_archive(label)) as source:
        # Check the literal file set, independent of the packager's module list.
        allowed = {OFFLINE, '01-试用说明.txt', 'API.md', LAUNCH[label], 'runtime/LICENSE',
                   'runtime/manifest.json', 'service/app.html', 'service/server.mjs',
                   'service/chatgpt.mjs', 'service/inference.mjs', 'service/prompts.mjs',
                   'service/login-diagnostics.mjs', 'service/windows-network.mjs',
                   'service/rubric-store.mjs', 'service/rubric-book.mjs',
                   'service/study-data.mjs', 'service/study-store.mjs'}
        if label == 'Windows':
            allowed.update(['00-登录检查.txt', 'runtime/win-x64/node.exe', 'runtime/win-arm64/node.exe'])
        else:
            allowed.update(['runtime/darwin-x64/node', 'runtime/darwin-arm64/node'])
        assert len(z.namelist()) == len(allowed)
        assert set(z.namelist()) == allowed
        for item in z.infolist():
            name = item.filename
            executable = name.endswith(('/node.exe', '/node', '.command'))
            mode = item.external_attr >> 16
            assert stat.S_ISREG(mode)
            assert stat.S_IMODE(mode) == (0o755 if executable else 0o644), name
            if name.startswith('runtime/'):
                continue
            data = z.read(item)
            check_content(name, data)
            if name.startswith('service/') or name == 'API.md':
                assert data == (ROOT / name).read_bytes(), name
        assert z.read('01-试用说明.txt') == text_file('guide.txt')
        offline = z.read(OFFLINE)
        assert offline == (OUT / OFFLINE).read_bytes()
        for removed in (b'id="rawControls"', b'id="cellSource"', b'id="rawZ"', b'id="decoder"', b'rawCanvas', b'decodeOriginal('):
            assert removed not in offline, removed
        for retained in (b'id="compareRaw"', b'id="rawView"', b'layerSection', b'id="layerConfidence"'):
            assert retained in offline, retained
        assert offline.count(b"connect-src 'none'") == 1
        assert z.read('service/app.html') == offline.replace(b"connect-src 'none'", b"connect-src 'self'")
        assert b'validateRubricBook' in offline and b'/v1/rubrics' in z.read('service/server.mjs')
        assert b'MGX Auto 0.15.1' in z.read('service/server.mjs')
        verify_launcher(z, label)
        verify_runtime(z, source, label)
        print(f'{path.name}  {path.stat().st_size:,} bytes  OK', flush=True)


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Please run the validation without -O')
    paths = {label: OUT / archive_name(label) for label in LAUNCH}
    assert (OUT / CHECKSUMS).read_text(encoding='utf-8').splitlines() == [
        file_hash(p) + '  ' + p.name for p in paths.values()]
    for label, path in paths.items():
        verify(label, path)
    # The verified module must start with no saved rules or personal settings.
    subprocess.run([NODE, '--input-type=module', '-e', '''
        import assert from 'node:assert/strict'
        import {emptyRubricBook,validateRubricBook} from './service/rubric-book.mjs'
        const book = validateRubricBook(emptyRubricBook())
        assert.equal(book.version, 1)
        assert.deepEqual(Object.keys(book.scopes).sort(), ['global','lineage','noise','sam','segmentation'])
        for (const entry of Object.values(book.scopes)) {
          assert.deepEqual(entry.rules, [])
          assert.equal(entry.allowEdits, true)
        }
    '''], check=True, cwd=ROOT)
    print('Verified independent bundles, clean rubric defaults, both CPU types and SHA-256 list.')
