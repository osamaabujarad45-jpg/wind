// W6-02: may an older server run on this database? It takes a `requested` order for a shop order, so a seat that still waits for its
// captain must be given back first: switch shared trips off and let the sweep finish. This only reads, and names no order or person.
//   node server/domain/trips-rollback.ts <database file>      exit 0: yes, 1: seats still wait, 2: the question could not be answered
import { DatabaseSync } from 'node:sqlite';

export const waitingSeatsSql = "SELECT COUNT(*) AS n FROM orders WHERE service = 'ride' AND status = 'requested'";

if (import.meta.main) {
  try {
    if (!process.argv[2]) throw new Error('Name the database file');
    const db = new DatabaseSync(process.argv[2], { readOnly: true });
    const waiting = Number((db.prepare(waitingSeatsSql).get() as { n: number }).n);
    db.close();
    console.log(waiting ? `Not yet: ${waiting} seat bookings still wait for their captain. Keep shared trips off until the sweep has given them back.` : 'No seat booking is waiting: an older server may start.');
    process.exitCode = waiting ? 1 : 0;
  } catch (error) { console.error((error as Error).message); process.exitCode = 2; }
}
