export const shortlistedTechnologyBenefits = {
  title: "OSEN technology benefits for invited teams",
  registration: "Participants must register on Craftora to qualify for applicable OSEN technology benefits.",
  offer: "The first 150 individual participants who complete registration on Craftora will receive one month of n8n Cloud Pro access.",
  cashPrize: "These software benefits are separate from the ₹50,000 cash prize pool.",
};

export function publishedTechnologyBenefits(
  resultsPublishedAt: string | null,
  resultStatus: string | null,
  paymentWave: string | null,
) {
  if (!resultsPublishedAt) return null;
  const invited = resultStatus === "selected" || (resultStatus === "waitlisted" && paymentWave === "backup");
  return invited ? shortlistedTechnologyBenefits : null;
}
