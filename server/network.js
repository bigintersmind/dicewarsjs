/**
 * The address to count a caller by. An IPv6 connection usually gets a whole /64 network and can use
 * any address in it, so the network counts as one caller. An IPv4 address stands for itself.
 *
 * All three Workers bundle this file. Deploy each of them after changing it.
 */
export function networkOf(address) {
  // No public IPv6 address starts with "::". Loopback does, and so does ::ffff:203.0.113.7, which
  // is IPv4.
  if (!address.includes(':') || address.startsWith('::')) return address;
  const [head, tail] = address.split('::');
  const groups = head.split(':');
  const rest = tail ? tail.split(':') : [];
  // "::" stands for the zero groups missing from eight.
  while (groups.length + rest.length < 8) groups.push('0');
  return `${[...groups, ...rest].slice(0, 4).join(':')}::/64`;
}
