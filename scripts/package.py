#!/usr/bin/env python3
"""Makes the .zip files to upload to the stores, in dist/.

    python3 scripts/package.py                 # all browsers
    python3 scripts/package.py firefox edge    # only these
    python3 scripts/package.py --unpacked      # also a folder of each, to try in the browser

The code is the same everywhere: only manifest.json differs. extension/ itself is the Chrome version.
Nothing is minified or bundled, so the stores need no separate source code.
"""
import argparse
import json
import re
import shutil
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / 'extension'
DIST = ROOT / 'dist'
SHIPPED = {'.js', '.html', '.css', '.png', '.woff2', '.txt'}  # anything else in extension/ is a mistake
CHROMIUM_ONLY = 'minimum_chrome_version'


def without_side_panel(manifest):
    del manifest['side_panel']
    manifest['permissions'].remove('sidePanel')


def firefox(manifest):
    without_side_panel(manifest)
    del manifest[CHROMIUM_ONLY]
    # Firefox has no background service workers. The same file runs as an event page.
    manifest['background'] = {'scripts': ['background.js'], 'type': 'module'}
    manifest['sidebar_action'] = {
        'default_panel': 'panel.html',
        'default_title': manifest['name'],
        'default_icon': manifest['icons'],
        'open_at_install': False,
    }
    manifest['action']['default_area'] = 'navbar'  # not hidden in the extensions menu: reading starts with this icon
    # Firefox's own default also turns http:// into https://, which breaks an AI server on the reader's computer.
    manifest['content_security_policy'] = {'extension_pages': "script-src 'self'; object-src 'self'"}
    manifest['browser_specific_settings'] = {'gecko': {
        'id': 'ostsync@iiretr0.github.io',  # never change this after publishing: it would become another extension
        'strict_min_version': '140.0',  # the first that asks for consent to data_collection_permissions
        # Pictures of manga pages go to the AI provider, and so does the reader's own key for it.
        'data_collection_permissions': {'required': ['websiteContent', 'authenticationInfo']},
    }}


def opera(manifest):
    without_side_panel(manifest)  # Opera has none, so background.js opens the panel in a window


def edge(manifest):
    pass


BROWSERS = {'firefox': firefox, 'opera': opera, 'edge': edge}


def build_manifest(browser):
    manifest = json.loads((SOURCE / 'manifest.json').read_text('utf-8'))
    manifest.pop('update_url', None)  # the stores set their own
    BROWSERS[browser](manifest)
    return manifest


def referenced(manifest):
    """The files that the manifest names."""
    yield from manifest['icons'].values()
    background = manifest['background']
    yield from background.get('scripts', [background.get('service_worker')])
    if 'side_panel' in manifest:
        yield manifest['side_panel']['default_path']
    if 'sidebar_action' in manifest:
        yield manifest['sidebar_action']['default_panel']


def problems(manifest, files):
    """What a store would refuse."""
    for key, longest in ('name', 45), ('description', 132):
        if len(manifest[key]) > longest:
            yield f'{key} is longer than {longest} characters'
        if found := re.search(r'chrome|opera|firefox|microsoft|edge', manifest[key], re.I):
            yield f'{key} contains "{found[0]}"'
    names = {path.relative_to(SOURCE).as_posix() for path in files}
    for name in referenced(manifest):
        if name not in names:
            yield f'{name} is named in the manifest but missing'
    for path in files:
        if path.suffix not in SHIPPED:
            yield f'{path.relative_to(ROOT)} does not belong in the package'


def contents(browser):
    files = sorted(path for path in SOURCE.rglob('*')
                   if path.is_file() and not any(part.startswith('.') for part in path.relative_to(SOURCE).parts)
                   and path != SOURCE / 'manifest.json')
    manifest = build_manifest(browser)
    if found := list(problems(manifest, files)):
        sys.exit(f'{browser}: ' + '; '.join(found))
    text = json.dumps(manifest, indent=2, ensure_ascii=False) + '\n'
    return manifest, {'manifest.json': text.encode(), **{path.relative_to(SOURCE).as_posix(): path.read_bytes() for path in files}}


def write_zip(path, files):
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for name, data in files.items():
            info = zipfile.ZipInfo(name)  # a fixed date, so that the same code always gives the same file
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            archive.writestr(info, data)


def main():
    parser = argparse.ArgumentParser(description='Makes the .zip files to upload to the stores, in dist/.')
    parser.add_argument('browsers', nargs='*', metavar='browser', help=f'{", ".join(BROWSERS)} (default: all)')
    parser.add_argument('--unpacked', action='store_true', help='also make a folder of each, to try in the browser')
    parser.add_argument('--out', type=Path, default=DIST, help='where to put them (default: dist/)')
    options = parser.parse_args()
    if unknown := set(options.browsers) - set(BROWSERS):
        parser.error(f'unknown browser: {", ".join(sorted(unknown))}')
    options.out.mkdir(parents=True, exist_ok=True)
    for browser in options.browsers or BROWSERS:
        manifest, files = contents(browser)
        for old in options.out.glob(f'ostsync-{browser}-*.zip'):
            old.unlink()
        path = options.out / f'ostsync-{browser}-{manifest["version"]}.zip'
        write_zip(path, files)
        print(f'{path}  {path.stat().st_size / 1024:.0f} KB, {len(files)} files')
        if options.unpacked:
            folder = options.out / browser
            shutil.rmtree(folder, ignore_errors=True)
            for name, data in files.items():
                (folder / name).parent.mkdir(parents=True, exist_ok=True)
                (folder / name).write_bytes(data)


if __name__ == '__main__':
    main()
