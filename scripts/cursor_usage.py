"""Reads Cursor plan usage by running the official cursor-agent CLI's /usage screen
in a pseudo-terminal, then writes cursor-usage.json for the Agent Panel.
Run: uv run --quiet --no-project --with pywinpty python -I cursor_usage.py
No model call is made; /usage is a local command of the Cursor CLI."""
import json, os, re, sys, threading, time

from winpty import PtyProcess

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'cursor-usage.json')
ANSI = re.compile(r'\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07|\x1b[=>()][0-9A-Za-z]?')


def capture(timeout=60):
    ps1 = os.path.expandvars(r'%LOCALAPPDATA%\cursor-agent\cursor-agent.ps1')
    p = PtyProcess.spawn(['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1, '--trust'],
                         dimensions=(50, 160), cwd=HERE)
    buf = []

    def reader():
        while True:
            try:
                chunk = p.read(65536)
            except Exception:
                return
            if chunk:
                buf.append(chunk)

    threading.Thread(target=reader, daemon=True).start()
    text = lambda: ANSI.sub('', ''.join(buf))
    deadline = time.time() + timeout
    try:
        # Wait for the input prompt to render.
        while time.time() < deadline and not re.search(r'(/ for commands|→|ctrl)', text(), re.I):
            time.sleep(0.3)
        time.sleep(2)
        for ch in '/usage':
            p.write(ch)
            time.sleep(0.08)
        time.sleep(1.2)
        p.write('\r')
        while time.time() < deadline:
            t = text()
            i = t.rfind('Usage •')
            if i >= 0 and 'Esc to close' in t[i:]:
                time.sleep(0.5)
                return text()
            if re.search(r'(not logged in|log in|authentication error)', t[-2000:], re.I):
                raise RuntimeError('Cursor CLI oturumu yok (cursor-agent login)')
            time.sleep(0.3)
        raise TimeoutError('Cursor /usage ekranı zamanında gelmedi')
    finally:
        try:
            p.write('\x1b'); time.sleep(0.3); p.write('\x03'); time.sleep(0.3); p.write('\x03')
        except Exception:
            pass
        p.terminate(force=True)


def num(s):
    return float(s.replace(',', ''))


def parse(t):
    block = t[t.rfind('Usage •'):]
    block = block[:block.find('Esc to close')]
    lines = block.splitlines()
    head = lines[0]
    m = re.search(r'Usage •\s*(.+?)\s{2,}Resets\s+(.+?)\s*$', head) or re.search(r'Usage •\s*(\S+)', head)
    data = {'plan': m.group(1).strip() if m else None,
            'resets': (m.group(2).strip() if m and m.lastindex and m.lastindex >= 2 else None),
            'rows': [], 'updatedAt': int(time.time() * 1000)}
    for ln in lines[1:]:
        r = re.match(r'^(\s*)(\S.*?)\s{2,}(\S.*?)\s{2,}[█░▓▒■□]+', ln)
        if not r:
            continue
        row = {'name': r.group(2).strip(), 'current': r.group(3).strip(), 'sub': len(r.group(1)) > 1}
        pm = re.search(r'(\d+(?:\.\d+)?)%', row['current'])
        dm = re.search(r'\$([\d.,]+)\s*/\s*\$([\d.,]+)', row['current'])
        if pm:
            row['percent'] = float(pm.group(1))
        elif dm:
            row['used'], row['limit'] = num(dm.group(1)), num(dm.group(2))
            row['percent'] = round(100 * row['used'] / row['limit'], 1) if row['limit'] else 0
        data['rows'].append(row)
    rem = re.search(r'\$([\d.,]+)\s+remaining', block)
    if rem:
        data['remaining'] = num(rem.group(1))
    if not data['rows']:
        raise ValueError('Kullanım satırları okunamadı')
    return data


def main():
    try:
        data = parse(capture())
        data['ok'] = True
    except Exception as e:  # keep the last good numbers, record the error
        try:
            with open(OUT, encoding='utf-8') as f:
                data = json.load(f)
        except Exception:
            data = {}
        data.update({'ok': False, 'error': str(e), 'errorAt': int(time.time() * 1000)})
    tmp = OUT + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    os.replace(tmp, OUT)
    sys.stdout.write(json.dumps(data, ensure_ascii=True))
    os._exit(0)


if __name__ == '__main__':
    main()
