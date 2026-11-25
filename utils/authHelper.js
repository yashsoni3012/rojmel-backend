/**
 * Helper to ensure complete multi-tenant user data isolation across all vendor APIs.
 */

const getAuthUserId = (req) => {
  if (!req.user) return null;
  return req.user.userId !== undefined ? req.user.userId : req.user._id;
};

/**
 * Returns query filter for scoping vendor queries strictly to the authenticated user.
 * Every vendor (regardless of role: admin, owner, or super_admin) sees ONLY their own
 * business records on vendor ledger endpoints (/api/incomes, /api/expenses, etc.).
 * Global Super Admin access is restricted exclusively to /api/admin/* endpoints.
 */
const getScopeFilter = (req) => {
  const uId = getAuthUserId(req);
  if (uId === null || uId === undefined) {
    // Fail-closed: never return {} (unfiltered) if userId is missing
    return { userId: -1 };
  }
  return { userId: uId };
};

module.exports = {
  getAuthUserId,
  getScopeFilter,
};
