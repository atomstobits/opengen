import device from './device.module.css';

/** A link can open the approval page without the code page, so both show this. */
export function DeviceWarning({ id }: { id?: string }) {
  return (
    <p id={id} className={device.warning}>
      Continue only if you just ran <code>opengen login</code> yourself. If someone sent you this
      link or code, close this page. Approving it lets them spend your credit.
    </p>
  );
}

/** What the approval page shows first when a terminal on another device asks. */
export function DeviceCheck({ userCode }: { userCode?: string }) {
  return (
    <div className={device.check}>
      <p>Check that your terminal shows this code.</p>
      <strong className={device.shown}>{userCode}</strong>
      <DeviceWarning />
    </div>
  );
}
