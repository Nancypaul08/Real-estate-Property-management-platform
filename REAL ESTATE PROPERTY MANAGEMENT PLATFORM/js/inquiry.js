document.addEventListener("DOMContentLoaded", async () => {
  const demo = window.PropertyProDemo;
  const form = document.querySelector("#inquiry-form");
  if (!demo || !form) return;
  await demo.ready;

  const visitDate = document.querySelector("#inq-date");
  const status = document.querySelector("#inquiry-status");
  const params = new URLSearchParams(window.location.search);
  const propertyId = params.get("id") || "";
  const property = demo.getProperties().find((item) => String(item.id) === propertyId);
  const propertyTitle = property?.title || params.get("property") || "Property inquiry";
  const heading = document.querySelector(".summary-body h3");
  if (heading) heading.textContent = propertyTitle;
  if (property) {
    const image = document.querySelector(".property-summary img, .summary-card img");
    if (image && property.image) { image.src = property.image; image.alt = property.title; }
    const summary = document.querySelector(".summary-body");
    const location = summary?.querySelector(".location-line, .meta");
    if (location) location.textContent = property.location || "";
    const price = summary?.querySelector(".price");
    if (price) price.textContent = `$${Number(property.price || 0).toLocaleString()}`;
    const type = summary?.querySelector(".type-badge");
    if (type) type.textContent = property.type || "Property";
    const specs = summary?.querySelectorAll(".spec-grid span");
    if (specs?.[0]) specs[0].textContent = `🛏 ${property.beds || 0} Beds`;
    if (specs?.[1]) specs[1].textContent = `🛁 ${property.baths || 0} Baths`;
    if (specs?.[2]) specs[2].textContent = property.area ? `📐 ${property.area}` : "Area details on request";
    if (specs?.[3]) specs[3].textContent = "PropertyPro listing";
  }

  const today = new Date();
  visitDate.min = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

  function showStatus(message, kind = "notice") {
    status.className = kind;
    status.replaceChildren(document.createTextNode(message));
  }

  const session = demo.getSession();
  if (session?.role === "user") {
    document.querySelector("#inq-name").value = session.name;
    document.querySelector("#inq-email").value = session.email;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const activeSession = demo.getSession();
    if (!activeSession) {
      showStatus("Please login or register before submitting an inquiry.", "notice demo-notice");
      const next = `${window.location.pathname}${window.location.search}`;
      const actions = document.createElement("span");
      actions.append(" ");
      const login = document.createElement("a");
      login.href = `login.html?next=${encodeURIComponent(next)}`;
      login.textContent = "Login";
      const register = document.createElement("a");
      register.href = `register.html?next=${encodeURIComponent(next)}`;
      register.textContent = "Register";
      actions.append(login, document.createTextNode(" or "), register, document.createTextNode(" to continue."));
      status.append(actions);
      return;
    }
    if (activeSession.role !== "user") {
      showStatus("Please sign in with a user account to submit an inquiry.", "notice demo-notice");
      return;
    }
    if (!form.reportValidity()) return;
    if (propertyId && (!property || property.deleted || !["Approved", "Available"].includes(property.status))) {
      showStatus("This property is unavailable. Choose an approved listing and try again.", "notice demo-notice");
      return;
    }

    const inquiryDetails = {
      phone: document.querySelector("#inq-phone").value,
      visitDate: visitDate.value,
      visitTime: document.querySelector("#inq-time").value,
      inquiryType: document.querySelector("#inq-type").value,
      message: document.querySelector("#inq-message").value.trim(),
      propertyTitle,
      propertyId,
    };
    const submitButton = form.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    let serverSaved = false;
    if (window.PropertyProApi?.available) {
      try {
        await window.PropertyProApi.request("/inquiries", { method: "POST", body: inquiryDetails });
        serverSaved = true;
      } catch (error) {
        submitButton.disabled = false;
        showStatus(error.message, "notice demo-notice");
        return;
      }
    }
    const saved = demo.saveInquiry(inquiryDetails);
    if (!saved && !serverSaved) {
      submitButton.disabled = false;
      showStatus("We couldn't save your inquiry in this browser. Check storage and try again.", "notice demo-notice");
      return;
    }
    showStatus("Inquiry submitted successfully. The property manager can now review it.", "notice");
    submitButton.disabled = true;
  });
});
