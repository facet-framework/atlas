#!/usr/bin/env python3
"""Validate and reproducibly package each browser-specific extension tree."""
import json
import re
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED


def validate(root, browser):
    manifest = json.loads((root / 'manifest.json').read_text())
    expected = {'scripts': ['background.js']} if browser == 'firefox' else {'service_worker': 'background.js'}
    if manifest.get('background') != expected:
        raise ValueError(f'{browser}: wrong background configuration')
    if browser == 'firefox' and manifest.get('browser_specific_settings', {}).get('gecko', {}).get('id') != 'atlas-browser@facet-framework.dev':
        raise ValueError('Firefox requires the stable extension identity')
    required = ['background.js', 'content.js', 'reader.html', 'reader.js', 'reader.css', 'account.html', 'account.js', 'account.css', 'LICENSE', 'PRIMER-LICENSE',
                'native-worker.js', 'scanner.wasm', 'wasm_exec.js',
                'popup.html', 'popup.js', 'popup.css', 'panel.html', 'panel.js', 'panel.css', 'layer.html', 'layer.js', 'layer.css', 'overlay-content.js']
    if browser != 'firefox':
        required += ['scan.html', 'scan.js']
    for name in required:
        if not (root / name).is_file():
            raise ValueError(f'{browser}: missing {name}')
    validate_locales(root, manifest, browser)
    for path in root.rglob('*'):
        if path.is_symlink():
            raise ValueError('Symlinks are not allowed in extension packages')
    return manifest


def validate_locales(root, manifest, browser):
    """Every __MSG_name__ in the manifest resolves in every packaged language."""
    names = set(re.findall(r'__MSG_(\w+)__', json.dumps(manifest)))
    if not names:
        return
    default = manifest.get('default_locale')
    locales = root / '_locales'
    if not default or not (locales / default / 'messages.json').is_file():
        raise ValueError(f'{browser}: manifest messages need _locales/{default}/messages.json')
    for messages in sorted(locales.glob('*/messages.json')):
        known = json.loads(messages.read_text())
        missing = sorted(name for name in names if not known.get(name, {}).get('message'))
        if missing:
            raise ValueError(f'{browser}: {messages.parent.name} lacks {", ".join(missing)}')


def package(dist, browser):
    root = dist / ('firefox' if browser == 'firefox' else 'extension')
    manifest = validate(root, browser)
    name = f'facet-atlas-{browser}-{manifest["version"]}'
    target = dist / (name + '.zip')
    with ZipFile(target, 'w', ZIP_DEFLATED, compresslevel=9) as archive:
        for path in sorted(root.rglob('*')):
            if path.is_file():
                entry = ZipInfo(str(Path(name) / path.relative_to(root)), date_time=(1980, 1, 1, 0, 0, 0))
                entry.external_attr = 0o100644 << 16
                entry.compress_type = ZIP_DEFLATED
                archive.writestr(entry, path.read_bytes())
    with ZipFile(target) as archive:
        if archive.testzip() is not None:
            raise ValueError('Archive integrity check failed')
        packed = json.loads(archive.read(name + '/manifest.json'))
        if packed != manifest:
            raise ValueError('Packaged manifest differs from validated manifest')
    return target


if __name__ == '__main__':
    dist = Path(__file__).resolve().parent.parent / 'dist'
    for browser in ['chrome', 'firefox']:
        target = package(dist, browser)
        print(f'{target}: {target.stat().st_size} bytes')
