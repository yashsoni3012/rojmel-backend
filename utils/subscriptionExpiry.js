const getSubscriptionExpiryFlags = (status, remainingDays) => {
  const days = Number(remainingDays) || 0;
  const isActiveAndUnexpired = status === 'active' && days > 0;

  return {
    isExpiringIn7Days: isActiveAndUnexpired && days <= 7,
    isExpiringIn3Days: isActiveAndUnexpired && days <= 3,
  };
};

module.exports = getSubscriptionExpiryFlags;
