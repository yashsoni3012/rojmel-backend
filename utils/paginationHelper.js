/**
 * Pagination helper to parse any frontend pagination request format
 * and return standard pagination response:
 * {
 *   pagination: {
 *     total_items: 2,
 *     total_page: 1,
 *     current_page: 1,
 *     item_per_page: 20,
 *     has_more: false
 *   }
 * }
 */

/**
 * Extracts and normalizes page, limit, and skip from req.query
 * @param {Object} query - req.query
 * @param {Number} defaultLimit - default items per page (default: 20)
 * @returns {{ page: number, limit: number, skip: number }}
 */
const getPaginationParams = (query = {}, defaultLimit = 20) => {
  let page = 1;
  if (query.page !== undefined && query.page !== null && query.page !== '') {
    page = parseInt(query.page, 10);
  } else if (query.pageIndex !== undefined && query.pageIndex !== null && query.pageIndex !== '') {
    const pi = parseInt(query.pageIndex, 10);
    page = isNaN(pi) ? 1 : (pi >= 0 ? pi + 1 : 1);
  } else if (query.currentPage !== undefined && query.currentPage !== null && query.currentPage !== '') {
    page = parseInt(query.currentPage, 10);
  } else if (query.current_page !== undefined && query.current_page !== null && query.current_page !== '') {
    page = parseInt(query.current_page, 10);
  } else if (query.p !== undefined && query.p !== null && query.p !== '') {
    page = parseInt(query.p, 10);
  }

  let limit = defaultLimit;
  const rawLimit =
    query.limit ??
    query.item_per_page ??
    query.itemsPerPage ??
    query.items_per_page ??
    query.pageSize ??
    query.page_size ??
    query.perPage ??
    query.per_page ??
    query.rowsPerPage ??
    query.rows_per_page ??
    query.size;

  if (rawLimit !== undefined && rawLimit !== null && rawLimit !== '') {
    const l = parseInt(rawLimit, 10);
    if (!isNaN(l) && l > 0) {
      limit = l;
    }
  }

  if (query.skip !== undefined || query.offset !== undefined) {
    const skipVal = parseInt(query.skip ?? query.offset, 10);
    if (!isNaN(skipVal) && skipVal >= 0) {
      page = Math.floor(skipVal / limit) + 1;
    }
  }

  page = Math.max(1, isNaN(page) ? 1 : page);
  const skip = (page - 1) * limit;

  return { page, limit, skip };
};

/**
 * Returns strictly the 5 required pagination fields:
 * - total_items
 * - total_page
 * - current_page
 * - item_per_page
 * - has_more
 */
const formatPagination = (totalItems, page, limit) => {
  const total = Math.max(0, parseInt(totalItems, 10) || 0);
  const totalPage = Math.ceil(total / limit) || 1;
  const hasMore = page < totalPage;

  return {
    pagination: {
      total_items: total,
      total_page: totalPage,
      current_page: page,
      item_per_page: limit,
      has_more: hasMore,
    },
  };
};

module.exports = {
  getPaginationParams,
  formatPagination,
};
