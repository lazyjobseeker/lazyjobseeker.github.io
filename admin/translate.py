import base64
import html
import json
import os
import re
import time
import urllib.request
import urllib.error

def request(url, data=None, method="GET", headers=None):
    payload = None if data is None else json.dumps(data).encode()
    req = urllib.request.Request(url, data=payload, method=method,
                                 headers={"Content-Type": "application/json", **(headers or {})})
    with urllib.request.urlopen(req, timeout=30) as response:
        return json.load(response)

def main():
    rid = os.environ["REQUEST_ID"]
    source, target = os.environ["SOURCE_LANG"], os.environ["TARGET_LANG"]
    if not re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", rid):
        raise ValueError("Invalid request ID")
    result = {"request_id": rid, "source": source, "target": target}
    try:
        title, body = os.environ["SOURCE_TITLE"], os.environ["SOURCE_BODY"]
        if (source, target) not in {("ko", "en"), ("en", "ko")} or not title.strip() or not body.strip() or len(title + body) > 20000:
            raise ValueError("Invalid translation input")
        key = os.environ["GOOGLE_TRANSLATION_API_KEY"]
        if not key:
            raise ValueError("Missing secret")
        response = request("https://translation.googleapis.com/language/translate/v2",
                           {"q": [title, body], "source": source, "target": target, "format": "text"},
                           "POST", {"X-Goog-Api-Key": key})
        translations = response["data"]["translations"]
        result.update(title=html.unescape(translations[0]["translatedText"]),
                      body=html.unescape(translations[1]["translatedText"]))
    except Exception:
        result["error"] = "Google translation failed. Check API secret, billing, quota and input."
    base = "https://api.github.com/repos/" + os.environ["GITHUB_REPOSITORY"]
    headers = {"Authorization": "Bearer " + os.environ["GH_TOKEN"],
               "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"}
    branch = "thought-translation-results"
    try:
        request(base + "/git/ref/heads/" + branch, headers=headers)
    except urllib.error.HTTPError as exc:
        if exc.code != 404:
            raise
        try:
            request(base + "/git/refs", {"ref": "refs/heads/" + branch,
                    "sha": os.environ["GITHUB_SHA"]}, "POST", headers)
        except urllib.error.HTTPError as create_error:
            if create_error.code != 422:
                raise
            request(base + "/git/ref/heads/" + branch, headers=headers)
    encoded = base64.b64encode(json.dumps(result, ensure_ascii=False).encode()).decode()
    for attempt in range(5):
        try:
            request(base + "/contents/results/" + rid + ".json",
                    {"message": "Translation result " + rid, "content": encoded, "branch": branch},
                    "PUT", headers)
            break
        except urllib.error.HTTPError as exc:
            if exc.code != 409 or attempt == 4:
                raise
            time.sleep(2 ** attempt)
    if "error" in result:
        raise SystemExit("Translation failed; error response published.")

if __name__ == "__main__":
    main()
