import { networkOf } from '../../server/network.js';

const hex = groups => groups.map(group => group.toString(16)).join(':');
// Node's URL parser writes an IPv6 address the standard way, with "::" for the longest run of zeros.
const standard = groups => new URL(`http://[${hex(groups)}]`).hostname.slice(1, -1);

describe('networkOf', () => {
  it('cuts an IPv6 address to its /64, wherever "::" hides the zeros', () => {
    // Each bit of the pattern turns one group after the first into a zero.
    const spellings = new Set();
    for (let pattern = 0; pattern < 2 ** 7; pattern++) {
      const groups = Array.from({ length: 8 }, (_, i) =>
        i > 0 && pattern & (1 << (i - 1)) ? 0 : 0x2000 + i
      );
      const address = standard(groups);
      spellings.add(address);
      expect([address, networkOf(address)]).toEqual([address, `${hex(groups.slice(0, 4))}::/64`]);
    }
    expect(spellings.size).toBe(2 ** 7);
    expect(spellings).toContain('2000::2003:2004:2005:2006:2007');
  });

  it('gives neighbouring networks different answers', () => {
    expect(networkOf('2001:db8:1:2::1')).toBe(networkOf('2001:db8:1:2:ffff:ffff:ffff:ffff'));
    expect(networkOf('2001:db8:1:2::1')).not.toBe(networkOf('2001:db8:1:3::1'));
  });

  it.each(['203.0.113.7', '::ffff:203.0.113.7', '::ffff:cb00:7107', '::1', 'unknown'])(
    'leaves %s alone',
    address => {
      expect(networkOf(address)).toBe(address);
    }
  );
});
