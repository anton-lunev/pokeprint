import net from 'node:net';
import { describe, expect, it } from 'vitest';
import { applyReachability, canConnect, nextCheck, probeTarget } from './printerReachability';

describe('probeTarget', () => {
  it('reads the Bonjour service behind a dnssd URI', () => {
    expect(
      probeTarget('dnssd://Canon%20TS8100%20series._ipps._tcp.local./?uuid=00000000-0000-1000-8000-0018211012b3')
    ).toEqual({ kind: 'bonjour', name: 'Canon TS8100 series', type: '_ipps._tcp' });
    expect(probeTarget('mdns://HP%20LaserJet._pdl-datastream._tcp.local')).toEqual({
      kind: 'bonjour',
      name: 'HP LaserJet',
      type: '_pdl-datastream._tcp',
    });
  });

  it('reads host and port from network URIs, with per-scheme default ports', () => {
    expect(probeTarget('ipp://192.168.1.20/ipp/print')).toEqual({ kind: 'tcp', host: '192.168.1.20', port: 631 });
    expect(probeTarget('ipps://printer.local:443/ipp/print')).toEqual({
      kind: 'tcp',
      host: 'printer.local',
      port: 443,
    });
    expect(probeTarget('socket://10.0.0.5')).toEqual({ kind: 'tcp', host: '10.0.0.5', port: 9100 });
    expect(probeTarget('lpd://user@printer/queue')).toEqual({ kind: 'tcp', host: 'printer', port: 515 });
    expect(probeTarget('ipp://[2001:db8::7]:631/ipp')).toEqual({ kind: 'tcp', host: '2001:db8::7', port: 631 });
  });

  it('unescapes DNS-SD instance names', () => {
    expect(probeTarget('dnssd://Office\\.Printer._ipp._tcp.local./')).toMatchObject({ name: 'Office.Printer' });
  });

  it('skips printers it cannot reach over the network', () => {
    expect(probeTarget('usb://Canon/TS8100%20series?serial=123')).toBeNull();
    expect(probeTarget('dnssd://not-a-service/')).toBeNull();
    expect(probeTarget('ipp://[fe80::1]:631/ipp')).toBeNull();
    expect(probeTarget('ipp://[v1.fe80::1+en0]:631/ipp')).toBeNull();
    expect(probeTarget('dnssd://%E0%A4%A/')).toBeNull();
  });
});

describe('nextCheck', () => {
  it('needs two failed probes in a row before reporting offline', () => {
    const first = nextCheck({ misses: 0, reachable: true }, false);
    expect(first).toEqual({ misses: 1, reachable: true });
    expect(nextCheck(first, false)).toEqual({ misses: 2, reachable: false });
  });

  it('resets on a successful or inconclusive probe', () => {
    expect(nextCheck({ misses: 3, reachable: false }, true)).toEqual({ misses: 0, reachable: true });
    expect(nextCheck({ misses: 3, reachable: false }, null)).toEqual({ misses: 0, reachable: null });
  });
});

describe('applyReachability', () => {
  const cups = ['offline-report', 'media-low-warning'];

  it('replaces CUPS offline reasons with "offline" when the printer does not answer', () => {
    expect(applyReachability(cups, false)).toEqual(['offline', 'media-low-warning']);
  });

  it('keeps the CUPS reasons when the printer answers or cannot be checked', () => {
    expect(applyReachability(cups, true)).toBe(cups);
    expect(applyReachability(cups, null)).toBe(cups);
  });
});

describe('canConnect', () => {
  it('treats a listening port and a refused connection as answering', async () => {
    const server = net.createServer().listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const { port } = server.address() as net.AddressInfo;
    expect(await canConnect('127.0.0.1', port)).toBe(true);
    server.close();
    await new Promise((resolve) => server.once('close', resolve));
    // Nothing listens there now, so the host refuses: it's on, just not accepting.
    expect(await canConnect('127.0.0.1', port)).toBe(true);
  });

  it('reports false when nothing answers in time', async () => {
    // TEST-NET-1 (RFC 5737) is never routed, so the connection can only time out or fail.
    expect(await canConnect('192.0.2.1', 9, 300)).toBe(false);
  });
});
