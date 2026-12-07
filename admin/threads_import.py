import base64, json, os, re, subprocess, tempfile, urllib.request, urllib.parse, urllib.error
from translate import request

def main():
    rid = os.environ['REQUEST_ID']
    if not re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', rid):
        raise SystemExit('Invalid request ID')
    key = base64.b64decode(os.environ['PUBLIC_KEY'], validate=True)
    if len(key) > 600:
        raise SystemExit('Invalid key')
    result = {'request_id': rid}
    try:
        cursor = os.environ.get('CURSOR', '')
        if len(cursor) > 2048: raise ValueError()
        params = {'fields':'id,text,timestamp,permalink,media_type','limit':25}
        if cursor: params['after'] = cursor
        token = os.environ['THREADS_ACCESS_TOKEN']
        if not token: raise ValueError()
        from collections import Counter
        kinds = Counter()
        posts = []
        scanned = 0
        seen = set()
        # Scan up to ten upstream pages, stopping at a page boundary.
        for page in range(10):
            req = urllib.request.Request('https://graph.threads.net/v1.0/me/threads?' + urllib.parse.urlencode(params), headers={'Authorization':'Bearer '+token})
            with urllib.request.urlopen(req, timeout=15) as response:
                data = json.load(response)
            for p in data['data']:
                kind = str(p.get('media_type'))
                kinds[kind if re.fullmatch(r'[A-Z_]{1,40}',kind) else 'UNKNOWN'] += 1
                scanned += 1
                pid = str(p.get('id',''))
                if kind != 'REPOST_FACADE' and isinstance(p.get('text'),str) and p['text'].strip() and re.fullmatch(r'[0-9]{1,30}',pid) and pid not in seen:
                    seen.add(pid)
                    posts.append({k:p.get(k) for k in ('id','text','timestamp','permalink')})
            paging = data.get('paging',{})
            cursor = paging.get('cursors',{}).get('after','') if paging.get('next') else ''
            if not cursor or cursor == params.get('after',''):
                cursor = ''
                break
            if len(posts) >= 25: break
            params['after'] = cursor
        result['posts'] = posts
        result['cursor'] = cursor
        print('Returned media type counts: '+json.dumps(kinds),flush=True)
        print('Threads lookup: scanned '+str(scanned)+' records; eligible posts '+str(len(posts))+'; more='+str(bool(cursor)),flush=True)
    except Exception as exc:
        detail = {'exception':type(exc).__name__}
        if isinstance(exc,urllib.error.HTTPError):
            detail['http_status'] = exc.code
            try:
                error = json.loads(exc.read(65536)).get('error',{})
                for k in ('code','error_subcode'):
                    if type(error.get(k)) is int: detail[k] = error[k]
                if error.get('type') in ('OAuthException','GraphMethodException','GraphAPIException'): detail['type'] = error['type']
            except Exception: pass
        print('Threads lookup diagnostic: '+json.dumps(detail),flush=True)
        result['error'] = 'Threads lookup failed: '+json.dumps(detail)
    # RSA-OAEP encrypted chunks; only the requesting browser has the private key.
    raw = json.dumps(result,ensure_ascii=False).encode()
    with tempfile.TemporaryDirectory() as d:
        path = d+'/key.der'
        with open(path,'wb') as f: f.write(key)
        chunks = []
        for i in range(0,len(raw),190):
            encrypted = subprocess.run(['openssl','pkeyutl','-encrypt','-pubin','-keyform','DER','-inkey',path,'-pkeyopt','rsa_padding_mode:oaep','-pkeyopt','rsa_oaep_md:sha256','-pkeyopt','rsa_mgf1_md:sha256'],input=raw[i:i+190],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,check=True).stdout
            chunks.append(base64.b64encode(encrypted).decode())
    payload = base64.b64encode(json.dumps({'chunks':chunks}).encode()).decode()
    base = 'https://api.github.com/repos/'+os.environ['GITHUB_REPOSITORY']
    headers = {'Authorization':'Bearer '+os.environ['GH_TOKEN'],'Accept':'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'}
    request(base+'/contents/import-results/'+rid+'.json',{'message':'Encrypted Threads import '+rid,'content':payload,'branch':'thought-translation-results'},'PUT',headers)
    print('Encrypted result saved',flush=True)
    if 'error' in result: raise SystemExit('Threads lookup failed; encrypted diagnostic saved')

if __name__ == '__main__':
    main()
