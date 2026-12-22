// The objects. +x is an object's front for vehicles; y is up; sizes are free (the stage fits each one to its frame).
// Style: chunky toy proportions, soft edges, limestone / clay / ink with honest food colours, no text and no brand marks.
import { car, scooter, truck, van, vehicles } from './models-vehicles.js';
import { food } from './models-food.js';
import { things } from './models-things.js';

export const models = { ...vehicles, ...food, ...things };
/** Vehicles that turn on the map (public/art/turn-*.webp): your captain's car in clay, other cars nearby in limestone. */
export const turning = { car: () => car(), 'car-near': () => car('#F2EADC'), van: () => van(), truck: () => truck(), scooter: () => scooter() };
