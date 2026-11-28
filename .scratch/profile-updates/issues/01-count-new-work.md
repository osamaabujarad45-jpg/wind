Status: resolved

# The profile dot misses new work until its notification is opened

Found 28 Nov 2026 by the final design review; the behaviour is the F5 server's.

FLOWS S9: the dot on your picture shows work waiting in another profile. `waitingProfileUpdates` (`server/main.ts`)
counts only notices marked `waiting`, and a notice is marked only when its link is resolved while in another mode. A
shop order that arrives while its owner is in Personal mode, with the push missed, shows no dot and no Account badge.

Wanted: mark a notice waiting when it is created for a user whose session is in another mode (or derive the count from
current work, e.g. open shop orders), with a server test. Cover an owner in Personal mode with no push
subscription: notices are created on the push delivery path today. The app already shows whatever `updates.count` says.

## Owner

Server lane (the F5 session under the 27 Nov split).

## Comments

On 28 Nov, the badge began counting shop requests still waiting for acceptance, even without push registration. Scoped notices sent to a different profile also count before they are opened. The SQLite profile suite checks the badge and link. The shared shop suite checks the query and the inbox with switching disabled.
