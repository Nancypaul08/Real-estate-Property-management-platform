// Demo authentication glue. Credentials are checked in the browser and are not secure.
document.addEventListener("DOMContentLoaded", async () => {
  const demo = window.PropertyProDemo;
  if (!demo) return;
  await demo.ready;
  const form = document.querySelector(".auth-form");
  if (!form || !document.querySelector("#login-role")) return;
  const next = new URLSearchParams(window.location.search).get("next");
  const registerLink = document.querySelector('a[href="register.html"]');
  if (next && registerLink) registerLink.href = `register.html?next=${encodeURIComponent(next)}`;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const email = document.querySelector("#email").value;
    const password = document.querySelector("#password").value;
    const role = document.querySelector("#login-role").value.split("/")[0];
    let result;
    try {
      if (window.PropertyProApi?.available) {
        const response = await window.PropertyProApi.request("/auth/login", {
          method: "POST",
          body: { email, password, role },
        });
        demo.setSession(response.user, `Login successful. Welcome back, ${response.user.name}.`, true);
        result = { ok: true, user: response.user, destination: `${response.user.role}/dashboard.html` };
      } else {
        result = demo.login(email, password, role);
      }
    } catch (error) {
      result = { ok: false, message: error.message };
    }
    const status = document.querySelector("#login-status");
    status.hidden = false;
    status.textContent = result.ok ? `Welcome back, ${result.user.name}.` : result.message;
    status.className = result.ok ? "notice" : "notice demo-notice";
    if (result.ok) window.setTimeout(() => {
      let destination = result.destination;
      if (next) {
        try {
          const target = new URL(next, window.location.href);
          if (target.origin === window.location.origin) destination = `${target.pathname}${target.search}${target.hash}`;
        } catch { /* Fall back to the role dashboard for invalid return paths. */ }
      }
      window.location.href = destination;
    }, 500);
  });
});
