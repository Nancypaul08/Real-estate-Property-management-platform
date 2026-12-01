// Shared summary helpers for role dashboards, backed by JSON seeds plus localStorage edits.
(() => {
  const demo = window.PropertyProDemo;
  if (!demo) return;
  window.PropertyProDashboard = {
    summary() {
      const users = demo.getUsers();
      const properties = demo.getProperties().filter((item) => !item.deleted);
      const bookings = demo.getBookings();
      const inquiries = demo.getInquiries();
      return {
        users: users.filter((item) => item.role === "user").length,
        vendors: users.filter((item) => item.role === "owner").length,
        properties: properties.length,
        approved: properties.filter((item) => item.status === "Approved" || item.status === "Available").length,
        pending: properties.filter((item) => item.status === "Pending").length,
        inquiries: inquiries.length,
        bookings: bookings.length,
        pendingBookings: bookings.filter((item) => item.status === "Pending").length,
      };
    },
  };
})();
