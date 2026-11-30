/**
 * In-process spend guard: stops taking reports once the estimated model spend of the day reaches the budget.
 * It uses list prices (USD per million tokens) and resets on restart, so a spend limit on the account is still needed.
 */
export function makeBudget({ dailyUsd = Number(process.env.DAILY_BUDGET_USD) || 1.5, inputPrice = 4, outputPrice = 20, reserveUsd = 0.05, now = () => Date.now() } = {}) {
  let day = null;
  let spent = 0;
  let pending = 0;
  const roll = () => {
    const today = Math.floor(now() / 86_400_000);
    if (today !== day) { day = today; spent = 0; }
  };
  return {
    /** Reserves room before the call, so parallel requests cannot all slip under the budget. */
    start() {
      roll();
      if (spent + pending + reserveUsd > dailyUsd) return false;
      pending += reserveUsd;
      return true;
    },
    finish(usage) {
      roll();
      pending = Math.max(0, pending - reserveUsd);
      const cost = ((usage?.input ?? 0) * inputPrice + (usage?.output ?? 0) * outputPrice) / 1e6;
      // A call that reports no usage (an error part way) is charged the reservation.
      spent += cost > 0 ? cost : reserveUsd;
    },
  };
}
