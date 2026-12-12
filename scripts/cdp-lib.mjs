// Launch a headless Chrome for one test run and talk to it over CDP.
// - A new profile folder per run, so no run inherits another's localStorage.
// - Chrome picks a free debugging port and reports it in DevToolsActivePort,
//   so a test can never connect to a browser left over from another run.
// - The browser is stopped and the profile removed when the process exits,
//   also after an exception.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';

const CHROME = 'google-chrome-stable';

export async function launch({ width = 1280, height = 800, scale = 1 } = {}) {
  const profile = `/tmp/opencode/chrome-profile-${process.pid}-${Date.now() % 1e6}`;
  const chrome = spawn(CHROME, [
    '--headless=new', '--no-sandbox',
    // Headless has no window system; without a GL it gives no WebGL at
    // all, and the wall needs it. SwiftShader is the software raster,
    // the same path an iGPU-styled run lands close to.
    '--use-gl=angle', '--use-angle=swiftshader',
    `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank',
  ], { stdio: 'ignore' });

  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    chrome.kill();
    // Chrome writes a few more files while it shuts down, so the folder
    // is removed only after the browser has exited. This also runs when
    // the process exits, where timers never fire, so the waiting is done
    // without them. A process that has exited but is not waited for yet
    // counts as gone (state Z in /proc).
    const pause = Atomics.wait.bind(null, new Int32Array(new SharedArrayBuffer(4)), 0, 0);
    const running = () => {
      try {
        return readFileSync(`/proc/${chrome.pid}/stat`, 'utf8').split(') ')[1][0] !== 'Z';
      } catch { return false; } // no such process
    };
    for (let i = 0; i < 40 && running(); i++) pause(100);
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* already gone */ }
  };
  process.once('exit', stop);

  const portFile = `${profile}/DevToolsActivePort`;
  let port = 0;
  for (let i = 0; i < 80 && !port; i++) {
    await new Promise((r) => setTimeout(r, 250));
    try { port = Number(readFileSync(portFile, 'utf8').split('\n')[0]); } catch { /* not written yet */ }
  }
  if (!port) { stop(); throw new Error('Chrome did not start'); }
  // The port is written before the debugger accepts connections.
  let targets = null;
  for (let i = 0; i < 40 && !targets; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); } catch { await new Promise((r) => setTimeout(r, 250)); }
  }
  if (!targets) { stop(); throw new Error('Chrome\'s debugger did not answer'); }

  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  let nextId = 0;
  const pending = new Map();
  const listeners = [];
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.data ?? ''})`));
      else resolve(msg.result);
    }
    for (const listener of listeners) listener(msg);
  };
  await new Promise((r) => { ws.onopen = r; });
  for (const method of ['Runtime.enable', 'Page.enable']) await send(method);
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });

  const evaluate = async (expression) => {
    const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (res.exceptionDetails) {
      throw new Error(`in the page: ${res.exceptionDetails.exception?.description ?? res.exceptionDetails.text}`);
    }
    return res.result.value;
  };
  /** Run a function for every CDP event, e.g. to collect exceptions. */
  const onEvent = (listener) => listeners.push(listener);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  /** Let the page settle: a few animation frames. */
  const frames = async (n = 3) => evaluate(`new Promise((ok) => {
    let left = ${n}; const step = () => (--left > 0 ? requestAnimationFrame(step) : ok(true)); requestAnimationFrame(step);
  })`);
  /** The dock's mode toggle: flip the wall to the mode named. The pill
   * carries one id (`hud-mode`); its text is the mode it is in, so a
   * click flips to the other one. */
  const setMode = async (mode) => {
    await evaluate(`(() => {
      const b = document.getElementById('hud-mode');
      if (b && b.textContent !== ${JSON.stringify(mode)} && !b.disabled) b.click();
      return true;
    })()`);
  };
  const mode = () => evaluate(`document.getElementById('hud-mode')?.textContent ?? ''`);

  return { send, evaluate, onEvent, wait, frames, setMode, mode, stop, exists: existsSync };
}
