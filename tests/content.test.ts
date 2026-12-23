import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

it('retries unchanged article after disabled capture, deduplicates accepted snapshots and handles reinjection', async () => {
  const send = vi.fn().mockResolvedValueOnce({ ok: false }).mockResolvedValue({ ok: true });
  let receive!: (message: {type:string},sender:{id:string}) => void;
  vi.stubGlobal('chrome', { runtime: { sendMessage: send, id: 'test', onMessage:{addListener: (fn: typeof receive) => { receive = fn; }} } });
  document.documentElement.innerHTML = readFileSync(resolve('tests/fixtures/nature.html'), 'utf8');
  const interact = () => document.dispatchEvent(new Event('pointerdown'));
  await import('../src/content');
  await Promise.resolve();
  expect(send).toHaveBeenCalledTimes(1);
  interact(); await Promise.resolve();
  expect(send).toHaveBeenCalledTimes(2);
  interact(); await Promise.resolve();
  expect(send).toHaveBeenCalledTimes(2);
  vi.resetModules();
  await import('../src/content');
  expect(send).toHaveBeenCalledTimes(3);
  receive({type:'CLEAR_CAPTURE'}, {id:'test'});
  expect(send).toHaveBeenCalledTimes(3);
  interact(); await Promise.resolve();
  expect(send).toHaveBeenCalledTimes(4);
  receive({type:'PAUSE_CAPTURE'}, {id:'test'});
  interact(); await Promise.resolve();
  expect(send).toHaveBeenCalledTimes(4);
  vi.unstubAllGlobals();
});
