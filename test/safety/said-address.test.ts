import { describe, expect, it } from 'vitest';
import { parseUrl } from '../../src/safety/domains.js';
import { MAX_SAID_ADDRESSES, localAddressesIn, saidByOwner, validSaidAddresses } from '../../src/safety/said-address.js';

describe('localAddressesIn (#713)', () => {
  it.each([
    ['open localhost:3000', ['localhost:3000']],
    ['Open LocalHost:3000 please', ['localhost:3000']],
    ['go to http://localhost:5173/dashboard?tab=1 and read it', ['localhost:5173']],
    ['check my router at 192.168.1.1.', ['192.168.1.1']],
    ['open (192.168.0.1), then stop', ['192.168.0.1']],
    ['open "10.0.0.5:8080"', ['10.0.0.5:8080']],
    ['open https://127.0.0.1:8443/admin', ['127.0.0.1:8443']],
    ['open printer.local', ['printer.local']],
    ['open http://nas/ now', ['nas']],
    ['open nas:5000', ['nas:5000']],
    ['open [::1]:3000', ['[::1]:3000']],
    ['open http://[fe80::1]/', ['[fe80::1]']],
    ['open app.localhost:4000', ['app.localhost:4000']],
    // spoken forms
    ['open localhost 3000', ['localhost:3000']],
    ['open local host 3000', ['localhost:3000']],
    ['open localhost port 3000', ['localhost:3000']],
    ['open localhost on port 3000.', ['localhost:3000']],
    ['open 192.168.1.20 on port 8123', ['192.168.1.20:8123']],
    // the default ports are the same as no port
    ['open localhost:80', ['localhost']],
    ['open https://localhost:443/', ['localhost']],
    ['open localhost 80', ['localhost']],
    // twice is once
    ['open localhost:3000 and reload localhost:3000', ['localhost:3000']],
    ['compare localhost:3000 with localhost:3001', ['localhost:3000', 'localhost:3001']],
  ])('%s', (text, want) => {
    expect(localAddressesIn(text)).toEqual(want);
  });

  it.each([
    'open youtube and play some jazz',
    'open example.com',
    'open https://example.com:8080/x',
    'what is the weather at 5:30',
    'remind me at 10:30 to call home',
    'read John 3:16',
    'open my nas',
    'is the internal build green',
    'open home',
    // number forms are never taken from a sentence
    'open 2130706433',
    'open 127.1',
    'open 0x7f000001',
    'open http://0177.0.0.1/',
    'open 10.5',
    'open [::ffff:127.0.0.1]',
    // credentials and bad ports
    'open http://user:pw@localhost:3000/',
    'open localhost:0',
    'open localhost:70000',
    'open localhost:3000x',
    // a public address is not this rule's business
    'open 8.8.8.8',
    'open 1.2.3.4:5',
  ])('nothing in: %s', (text) => {
    expect(localAddressesIn(text)).toEqual([]);
  });

  it('a bare number after an address other than localhost is not a port', () => {
    expect(localAddressesIn('open 192.168.1.1 3000')).toEqual(['192.168.1.1']);
  });

  it(`keeps at most ${MAX_SAID_ADDRESSES} addresses`, () => {
    const text = 'open 10.0.0.1 10.0.0.2 10.0.0.3 10.0.0.4 10.0.0.5 10.0.0.6';
    expect(localAddressesIn(text)).toEqual(['10.0.0.1', '10.0.0.2', '10.0.0.3', '10.0.0.4']);
  });
});

describe('validSaidAddresses (#713)', () => {
  it('accepts what localAddressesIn writes', () => {
    for (const text of ['open localhost:3000', 'open http://nas/', 'open [::1]:3000 and 192.168.1.1', 'open printer.local on port 631']) {
      const said = localAddressesIn(text);
      expect(said.length).toBeGreaterThan(0);
      expect(validSaidAddresses(said)).toEqual(said);
    }
  });

  it.each([
    [undefined],
    [null],
    ['localhost'],
    [{ 0: 'localhost' }],
    [[1]],
    [['example.com']],
    [['8.8.8.8']],
    [['http://localhost']],
    [['LOCALHOST']],
    [['localhost:80']],
    [['localhost/x']],
    [['127.1']],
    [['localhost', 'example.com']],
    [['10.0.0.1', '10.0.0.2', '10.0.0.3', '10.0.0.4', '10.0.0.5']],
    [[`${'a'.repeat(90)}.local`]],
  ])('refuses the whole list: %j', (v) => {
    expect(validSaidAddresses(v)).toEqual([]);
  });
});

describe('saidByOwner (#713)', () => {
  const said = (url: string, list: string[]) => saidByOwner(parseUrl(url)!, list);

  it('matches the same host and port, any path, http or https', () => {
    expect(said('http://localhost:3000/', ['localhost:3000'])).toBe(true);
    expect(said('https://localhost:3000/a/b?c=1#d', ['localhost:3000'])).toBe(true);
    expect(said('http://192.168.1.1/login', ['192.168.1.1'])).toBe(true);
    expect(said('https://192.168.1.1/', ['192.168.1.1'])).toBe(true);
    expect(said('http://[::1]:3000/', ['[::1]:3000'])).toBe(true);
    expect(said('blob:http://localhost:3000/1234', ['localhost:3000'])).toBe(true);
  });

  it('a number form of a said address is the same address', () => {
    expect(said('http://2130706433:3000/', ['127.0.0.1:3000'])).toBe(true);
  });

  it('another port, another host or another name for the same machine is not what was said', () => {
    expect(said('http://localhost:3001/', ['localhost:3000'])).toBe(false);
    expect(said('http://localhost/', ['localhost:3000'])).toBe(false);
    expect(said('http://localhost:3000/', ['localhost'])).toBe(false);
    expect(said('http://127.0.0.1:3000/', ['localhost:3000'])).toBe(false);
    expect(said('http://192.168.1.2/', ['192.168.1.1'])).toBe(false);
    expect(said('http://localhost.example.com:3000/', ['localhost:3000'])).toBe(false);
    expect(said('http://localhost:3000/', [])).toBe(false);
  });

  it('never matches a URL that is not a web page', () => {
    expect(said('file:///etc/hosts', ['localhost'])).toBe(false);
    expect(said('about:blank', ['localhost'])).toBe(false);
  });
});
