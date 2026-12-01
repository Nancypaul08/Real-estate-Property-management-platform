const registrationForm = document.querySelector(".auth-form");

if (registrationForm) {
  const password = document.querySelector("#reg-password");
  const confirmation = document.querySelector("#confirm-password");
  const status = document.querySelector("#register-status");
  const next = new URLSearchParams(window.location.search).get("next");
  const loginLink = document.querySelector('a[href="login.html"]');
  if (next && loginLink) loginLink.href = `login.html?next=${encodeURIComponent(next)}`;

  function validatePasswordMatch() {
    confirmation.setCustomValidity(
      confirmation.value && confirmation.value !== password.value
        ? "Passwords do not match."
        : "",
    );
  }

  password.addEventListener("input", validatePasswordMatch);
  confirmation.addEventListener("input", validatePasswordMatch);
  registrationForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    validatePasswordMatch();
    if (!registrationForm.reportValidity()) return;
    await window.PropertyProDemo.ready;

    const details = {
      name: document.querySelector("#full-name").value,
      email: document.querySelector("#reg-email").value,
      phone: document.querySelector("#phone").value,
      role: document.querySelector("#user-type").value.startsWith("owner/") ? "owner" : "user",
    };
    let result;
    try {
      if (window.PropertyProApi?.available) {
        const response = await window.PropertyProApi.request("/auth/register", {
          method: "POST",
          body: { ...details, password: password.value },
        });
        window.PropertyProDemo.setSession(response.user, `Registration successful. Welcome, ${response.user.name}.`, true);
        result = { ok: true, user: response.user };
      } else {
        result = window.PropertyProDemo.registerUser(details);
      }
    } catch (error) {
      result = { ok: false, message: error.message };
    }
    status.hidden = false;
    status.textContent = result.ok
      ? `Registration successful! Welcome, ${result.user.name}.`
      : result.message;
    status.className = result.ok ? "notice" : "notice demo-notice";
    if (result.ok) window.setTimeout(() => {
      let destination = `${result.user.role}/dashboard.html`;
      if (next) {
        try {
          const target = new URL(next, window.location.href);
          if (target.origin === window.location.origin) destination = `${target.pathname}${target.search}${target.hash}`;
        } catch { /* Use the normal role dashboard for invalid return paths. */ }
      }
      window.location.href = destination;
    }, 500);
  });
}
