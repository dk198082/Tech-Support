/* EMERGENCY PAUSE: native send-time case-subject enforcement is disabled.
 * Approved by IT after unrelated Outlook replies were blocked and manifest
 * removal/update had not reached affected clients.
 *
 * Keep this URL and action name compatible with already-installed manifests.
 * Complete synchronously without Office item access, SSO, network or timers.
 * This does not verify a case or alter any part of the outgoing message.
 * Do not restore enforcement without renewed approval and non-admin native
 * Outlook acceptance tests. Runtime load failures remain controlled by Outlook.
 */
(function () {
  "use strict";
  function check(event) {
    event.completed({ allowEvent: true });
  }
  Office.actions.associate("techdeskCheckSendSubject", check);
})();
