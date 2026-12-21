import * as z from './zod-subset';

// Disable Zod v4's JIT `new Function("")` probe in browsers: even though Zod
// catches the EvalError cleanly, strict CSPs still report a securitypolicyviolation
// inspector issue in DevTools and Lighthouse Best Practices.
if (typeof window !== 'undefined') {
  z.config({ jitless: true });
}

export { z };
