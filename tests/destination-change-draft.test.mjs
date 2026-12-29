import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const card = readFileSync(new URL('../src/destination-change.tsx', import.meta.url), 'utf8');
const order = readFileSync(new URL('../src/app/order/[id].tsx', import.meta.url), 'utf8');

test('destination change draft is owned by the stable order screen', () => {
  assert.match(card, /draft: DestinationChangeDraft/);
  assert.match(card, /onDraftChange: Dispatch<SetStateAction<DestinationChangeDraft>>/);
  assert.match(card, /updateDraft\(\{ note: value \}\)/);
  assert.match(order, /const \[destinationDraft, setDestinationDraft\] = useState<DestinationChangeDraft>/);
  assert.match(order, /draft=\{visibleDestinationDraft\} onDraftChange=\{updateDestinationDraft\}/);
  assert.match(order, /const destinationContext = order\.destinationChange \? destinationCard : null/);
});
