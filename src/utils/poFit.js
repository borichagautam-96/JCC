// How a claim of `claimAmount` would sit in a PO's budget. The over-budget rule is the one the claim
// form applies on Submit (VoucherRequestPage): blocked if the PO is already overspent, or if what is
// used plus this claim is more than the total. Filling a PO exactly is allowed.
export const NEAR_LIMIT = 0.9;   // the same 90% the server calls "near limit"

export const poFit = ({ totalAmount, usedAmount, claimAmount }) => {
    const total = Number(totalAmount) || 0;
    const used = Number(usedAmount) || 0;
    const claim = Math.max(0, Number(claimAmount) || 0);
    const after = used + claim;

    const alreadyOver = total - used < 0;
    const over = alreadyOver || (claim > 0 && after > total);
    const overBy = !over ? 0 : alreadyOver ? used - total : after - total;
    const state = over ? 'over' : total > 0 && after >= total * NEAR_LIMIT ? 'near' : 'ok';

    // The bar is as long as the budget, or as long as everything claimed once that is bigger.
    const span = Math.max(total, after) || 1;
    return {
        total, used, claim, after, state, alreadyOver, overBy,
        left: total - after,
        usedShare: Math.min(1, used / span),
        claimShare: Math.min(1, claim / span),
        limitShare: Math.min(1, total / span),
    };
};
