// Fixture writes carry the version displayed by the merchant queue.
export async function reviewMerchant(call, path, request) {
  const { token, body } = request;
  const id = Number(path.split('/')[3]);
  const { merchants } = await call('/admin/merchants', { token });
  const expectedUpdatedAt = merchants.find(merchant => merchant.id === id)?.updatedAt ?? 0;
  return { ...request, body: { expectedUpdatedAt, ...body } };
}

export async function callReviewedMerchant(call, path, request) {
  return call(path, await reviewMerchant(call, path, request));
}

export async function callReviewedMerchantForAccount(call, path, account, body) {
  return callReviewedMerchant((url, request) => call(url, account, request.body), path, { body });
}
