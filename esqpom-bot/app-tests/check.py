#!/usr/bin/env python3
"""Check the static Dispatcher bundle and optionally compare its GitHub Pages copy."""

import argparse
from html.parser import HTMLParser
from pathlib import Path, PurePosixPath
import re
import ssl
import sys
import time
from urllib.error import URLError
from urllib.parse import unquote, urlencode, urlsplit
from urllib.request import HTTPSHandler, HTTPRedirectHandler, Request, build_opener


APP = Path(__file__).resolve().parent.parent / "app"
PUBLIC = "https://wooncer.github.io/justtest/esqpom-bot/app/"
FILES = frozenset("""
    account.js app.js backend-address.js deployment.js index.html local-app.js local.html
    local.js model.js parse.js recorder.js review.js speech-cache.js speech-client.js
    speech-worker.js style.css tasks.js theme.js time.js voice.js
""".split())
JS_REFERENCES = (
    re.compile(r'''(?m)^\s*(?:import\s+|export\s+(?=[{*]))(?:[\w\s,*{}]+\bfrom\s*)?(['"])([^'"\n]+)\1'''),
    re.compile(r'''\bimport\s*\(\s*(['"])([^'"\n]+)\1\s*\)'''),
    re.compile(r'''\bnew URL\(\s*(['"])([^'"\n]+)\1\s*,\s*import\.meta\.url\s*\)'''),
    re.compile(r'''\b(?:href|src)\s*=\s*(['"])(\.{1,2}/[^'"\s]+)\1'''),
)
CREDENTIAL = re.compile(
    r"-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----"
    r"|\b(?:gsk_|gh[pousr]_|github_pat_|sk-(?:proj-)?|xox[baprs]-)[A-Za-z0-9_-]{20,}"
    r"|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b"
    r"|\b[0-9]{7,15}:[A-Za-z0-9_-]{30,50}\b"
    r"|\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{12,}\b"
    r"""|(?i:\b(?:api[_-]?key|bot[_-]?token|password[_-]?pepper|speech[_-]?master|"""
    r"""owner[_-]?setup[_-]?hash|telegram[_-]?secret|access[_-]?token)\b)['"]?\s*[:=]\s*['"][^'"\r\n]{16,}['"]"""
)


def require(condition, message):
    if not condition:
        raise ValueError(message)


class Page(HTMLParser):
    def __init__(self, source):
        super().__init__(convert_charrefs=True)
        self.refs = set()
        self.modules = set()
        self.policy = None
        self.feed(source)
        self.close()

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        for key in ("href", "src"):
            if values.get(key):
                self.refs.add(values[key])
        require(tag != "base", "a <base> tag changes the local asset paths")
        if tag == "meta" and (values.get("http-equiv") or "").lower() == "content-security-policy":
            require(self.policy is None, "more than one Content-Security-Policy")
            self.policy = values.get("content") or ""
        if tag == "script":
            require(self.policy, "Content-Security-Policy must precede scripts")
            if values.get("type") == "module":
                self.modules.add(values.get("src"))


def check_reference(file, reference, module=False):
    url = urlsplit(reference)
    if module:
        require(url.scheme == 'https' or reference.startswith(('./', '../')),
                f"{file}: module import must be relative or use HTTPS")
    if not url.path or url.scheme or url.netloc:
        return
    path = PurePosixPath(unquote(url.path))
    require(
        not path.is_absolute() and ".." not in path.parts and str(path) in FILES,
        f"{file}: missing local asset {reference!r}",
    )


def check_pages(sources):
    for name, module, connection in (
        ("index.html", "./app.js", "connect-src https:"),
        ("local.html", "./local-app.js", "connect-src 'none'"),
    ):
        page = Page(sources[name])
        for reference in sorted(page.refs):
            check_reference(name, reference)
        policy = {part.strip() for part in (page.policy or "").split(";")}
        require(page.modules == {module}, f"{name}: wrong JavaScript entry point")
        require(connection in policy and "worker-src 'self'" in policy, f"{name}: wrong CSP")
        require("./style.css" in page.refs, f"{name}: style.css is not linked")

    deployment = dict(re.findall(r"(?m)^export const (\w+)\s*=\s*(true|false)\s*;?\s*$", sources["deployment.js"]))
    require(
        deployment == {"staticPages": "true", "localPC": "false", "speechProxy": "false"},
        "deployment.js: expected flags for GitHub Pages",
    )
    for file, markers, message in (
        ("account.js", ("inviteAddress(location.hash)", "backendAddress(", "pendingInvite", "selectServer", "sessionStorage"),
         "server selection and origin-scoped sessions are required"),
        ("backend-address.js", ("https:", "export function backendAddress", "export function inviteAddress"),
         "HTTPS address and invitation validation are required"),
        ("local-app.js", ("from './local.js'",), "local entry point must use the demo account adapter"),
        ("speech-worker.js", ("speechFetch(", "speechProxy", "whisperRevision"), "speech worker must use the fixed speech cache"),
        ("speech-cache.js", ("caches?.open(", "indexedDB.open(", "cache.match(", "cache.put("), "persistent speech cache is missing"),
    ):
        require(all(marker in sources[file] for marker in markers), f"{file}: {message}")


def check_local():
    entries = {path.name: path for path in APP.iterdir()}
    missing = ", ".join(sorted(FILES - entries.keys()))
    extra = ", ".join(sorted(entries.keys() - FILES))
    require(not missing and not extra, f"app/: missing [{missing}]; unexpected [{extra}]")
    assets, sources = {}, {}
    for name, path in sorted(entries.items()):
        require(path.is_file() and not path.is_symlink(), f"{name}: expected a regular file")
        assets[name] = path.read_bytes()
        sources[name] = assets[name].decode("utf-8")
        require(sources[name].strip(), f"{name}: empty file")
        require("chatgpt.site" not in sources[name].lower(), f"{name}: old server address")
        require(not CREDENTIAL.search(sources[name]), f"{name}: possible embedded credential")
        if path.suffix == ".js":
            for index, pattern in enumerate(JS_REFERENCES):
                for match in pattern.finditer(sources[name]):
                    check_reference(name, match[2], module=index < 2)
    check_pages(sources)
    return assets


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def check_live(assets):
    opener = build_opener(HTTPSHandler(context=ssl.create_default_context()), NoRedirect())
    query = urlencode({"dispatcher_check": time.time_ns()})
    headers = {"Cache-Control": "no-cache", "Pragma": "no-cache", "Accept-Encoding": "identity"}
    differences = []
    for name, local in assets.items():
        try:
            request = Request(PUBLIC + name + "?" + query, headers=headers)
            with opener.open(request, timeout=15) as response:
                if response.status != 200 or response.read(len(local) + 1) != local:
                    differences.append(f"{name}: published bytes differ")
        except (URLError, OSError) as exc:
            differences.append(f"{name}: {exc}")
    require(not differences, "GitHub Pages check failed:\n  " + "\n  ".join(differences))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", help="compare all local files with GitHub Pages over HTTPS")
    args = parser.parse_args()
    try:
        assets = check_local()
        print(f"OK: {len(assets)} local static assets")
        if args.live:
            check_live(assets)
            print(f"OK: {len(assets)} matching files at {PUBLIC}")
    except (OSError, ValueError) as exc:
        print(f"FAIL: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
