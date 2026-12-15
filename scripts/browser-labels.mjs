// Exact rendered content, including optional Unicode isolation around interpolated user input.
const escape = text => text.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
export const visibleText = text => new RegExp('^[\\u2066-\\u2069]*' + escape(text) + '[\\u2066-\\u2069]*$');
export const priceLabel = template => new RegExp('^' + template.split('{p}').map(escape).join('.*[0-9].*') + '$');
export const pinLabel = (c, fallback) => new RegExp('^(?:' + priceLabel(c.pinNeededUse).source.slice(1, -1) + '|' + escape(fallback) + ')$');
export const acceptJobLabel = c => new RegExp('^' + escape(c.accept) + '(?:\\s|$)');

export async function cancelFree(page, c) {
  await page.getByRole('button', { name: c.cancelOrder, exact: true }).click();
  await page.getByRole('radio', { name: c.cancelReason_plans, exact: true }).click();
  await page.getByRole('button', { name: c.cancelOrderFree, exact: true }).click();
}
