"""Build the two MGX Auto 0.15.1 portable archives using verified local release runtimes."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import file_digest, sha256
import json
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parent
OUT = ROOT / 'dist'
CACHE = ROOT / 'runtime-cache'
# Pin the trusted release itself. Never use a checksum supplied by the cache.
RUNTIME_SOURCES = {
    'Windows': ('MGX-Auto-0.8-Windows-免安装版.zip',
                '330bcd4f34e60f2af74aa34cfcb15375ecfdfa0341dddadc2c1c9dba257820ce'),
    'Mac': ('MGX-Auto-0.8-Mac-免安装版.zip',
            '755d028b5c0194a1bf7155241e77ccce6d2867a5684d8d72f6aa3e58da8908d3'),
}
NAME = 'MGX-Auto-0.15.1'
OFFLINE = NAME + '.html'
CHECKSUMS = NAME + '-免安装版-SHA256.txt'
MODULES = ('chatgpt', 'inference', 'login-diagnostics', 'server', 'windows-network',
           'rubric-store', 'rubric-book', 'prompts', 'study-data', 'study-store')
LAUNCH = {'Windows': 'Start-Windows.cmd', 'Mac': 'Start-Mac.command'}
PLATFORM = {'Windows': 'win', 'Mac': 'darwin'}
NODE = os.environ.get('NODE') or 'node'


def file_hash(path):
    with path.open('rb') as stream:
        return file_digest(stream, 'sha256').hexdigest()


def text_file(name):
    return (ROOT / name).read_text(encoding='utf-8-sig').replace('\n', '\r\n').encode('utf-8-sig')


def archive_name(label):
    return f'{NAME}-{label}-免安装版.zip'


def runtime_archive(label):
    filename, expected = RUNTIME_SOURCES[label]
    archive = CACHE / filename
    if not archive.is_file():
        raise FileNotFoundError(f'Place the original 0.8 release ZIP at {archive}')
    if file_hash(archive) != expected:
        raise ValueError(f'Runtime archive SHA-256 mismatch: {filename}')
    return archive


def check_content(name, data):
    forbidden = (b'/Users/', b'wxid_', b'fake-http-key',
                 b'fake-chat-token', b'local-test-only', b'secret_code', b'secret_access',
                 b'secret_refresh', b'raw-secret', b'sk-proj-', b'-----BEGIN PRIVATE KEY-----')
    if any(value in data for value in forbidden) or re.search(rb'\bsk-[a-zA-Z0-9_-]{25,}', data):
        raise ValueError(f'Unexpected local or test data in {name}')


def assets():
    # Only named sources are eligible. In particular never walk the user profile,
    # app configuration, temporary test fixtures or directories of experimental data.
    files = {
        OFFLINE: (OUT / OFFLINE).read_bytes(),
        'service/app.html': (ROOT / 'service/app.html').read_bytes(),
        '01-试用说明.txt': text_file('guide.txt'),
        'API.md': (ROOT / 'API.md').read_bytes(),
    }
    for module in MODULES:
        name = f'service/{module}.mjs'
        subprocess.run([NODE, '--check', ROOT / name], check=True)
        files[name] = (ROOT / name).read_bytes()
    page = files[OFFLINE]
    if (page.count(b"connect-src 'none'") != 1
            or page.replace(b"connect-src 'none'", b"connect-src 'self'") != files['service/app.html']
            or b'0.15.1' not in page.partition(b'<script>')[0] or b'rubric' not in page.lower()):
        raise ValueError('Regenerate the 0.15.1 HTML pages before packaging')
    for name, data in files.items():
        check_content(name, data)
    return files


def write_item(z, name, data, executable=False):
    item = ZipInfo(name, date_time=(2026, 12, 28, 0, 0, 0))
    item.create_system = 3
    item.external_attr = (0o100755 if executable else 0o100644) << 16
    z.writestr(item, data, compress_type=ZIP_DEFLATED, compresslevel=6)


def package(label, folder, common):
    target = folder / archive_name(label)
    launcher = LAUNCH[label]
    with ZipFile(runtime_archive(label)) as source, ZipFile(target, 'w') as dest:
        cmd = (ROOT / 'portable/launchers' / launcher).read_bytes()
        if label == 'Windows':
            if not all(flag in cmd for flag in (b'--windows-network', b'--use-system-ca', b'\r\n')):
                raise ValueError('Windows network launcher is missing')
            guide = text_file('guide-login.txt')
            check_content('guide-login.txt', guide)
            write_item(dest, '00-登录检查.txt', guide)
        check_content(launcher, cmd)
        if OFFLINE.encode() not in cmd or b'--no-global-search-paths' not in cmd:
            raise ValueError(f'Invalid launcher: {launcher}')
        write_item(dest, launcher, cmd, label == 'Mac')
        for name, data in common.items():
            write_item(dest, name, data)
        for name in ('runtime/manifest.json', 'runtime/LICENSE'):
            write_item(dest, name, source.read(name))
        manifest = json.loads(source.read('runtime/manifest.json'))
        binaries = manifest['binaries']
        wanted = {PLATFORM[label] + '-' + arch for arch in ('arm64', 'x64')}
        if (manifest['version'] != 'v26.15.1' or len(binaries) != 2
                or {item['target'] for item in binaries} != wanted):
            raise ValueError(f'Wrong runtime for {label}')
        for item in binaries:
            path = 'runtime/' + item['target'] + ('/node.exe' if label == 'Windows' else '/node')
            binary = source.read(path)
            if item['path'] != path or sha256(binary).hexdigest() != item['sha256']:
                raise ValueError(f'Runtime mismatch: {path}')
            write_item(dest, path, binary, True)
            del binary
    with ZipFile(target) as z:
        bad = z.testzip()
        if bad is not None:
            raise ValueError(f'Corrupt ZIP member: {bad}')
    return target


def main():
    OUT.mkdir(exist_ok=True)
    common = assets()
    with TemporaryDirectory(prefix='mgx-v010-', dir=OUT) as tmp:
        folder = Path(tmp)
        with ThreadPoolExecutor(max_workers=2) as pool:
            packages = list(pool.map(lambda label: package(label, folder, common), LAUNCH))
        checks = ''.join(f'{file_hash(p)}  {p.name}\n' for p in packages)
        (folder / CHECKSUMS).write_text(checks, encoding='utf-8', newline='\n')
        for path in [*packages, folder / CHECKSUMS]:
            os.replace(path, OUT / path.name)
        print(checks, end='')


if __name__ == '__main__':
    main()
