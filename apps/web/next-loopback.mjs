// Runs the Next CLI so that `--hostname localhost` listens on 127.0.0.1.
//
// Next renames 127.0.0.1 to localhost inside proxy.ts. When the server itself is named 127.0.0.1,
// every rewrite there looks like another website, so Next sends the page over HTTP to itself. If
// that kept-open connection is closing at the same moment, the visitor gets a bare 500. Naming the
// server localhost keeps rewrites inside Next. Some systems resolve localhost to ::1 first, which
// would refuse http://127.0.0.1, so ask for IPv4 first.
import dns from 'node:dns';
import { createRequire } from 'node:module';

dns.setDefaultResultOrder('ipv4first');
createRequire(import.meta.url)('next/dist/bin/next');
