const { TripDeparture, Booking } = require('../models');

const sessOpt = (session) => (session ? { session } : {});

// Atomically holds `n` seats on an open departure. Returns the updated departure or null if
// there were not enough seats (or the departure is not open).
async function holdSeats(departureId, n, { session = null } = {}) {
  return TripDeparture.findOneAndUpdate(
    { _id: departureId, status: 'open', seatsAvailable: { $gte: n } },
    { $inc: { seatsAvailable: -n } },
    { returnDocument: 'after', ...sessOpt(session) }
  );
}

// Releases seats, never exceeding total capacity.
async function releaseSeats(departureId, n, { session = null } = {}) {
  return TripDeparture.findOneAndUpdate(
    { _id: departureId },
    [{ $set: { seatsAvailable: { $min: ['$totalCapacity', { $add: ['$seatsAvailable', n] }] } } }],
    { returnDocument: 'after', updatePipeline: true, ...sessOpt(session) }
  );
}

// Moves the confirmed-seat counter by `delta`, never below zero.
async function adjustConfirmedSeats(departureId, delta, { session = null } = {}) {
  return TripDeparture.findOneAndUpdate(
    { _id: departureId },
    [{ $set: { confirmedSeats: { $max: [0, { $add: [{ $ifNull: ['$confirmedSeats', 0] }, delta] }] } } }],
    { returnDocument: 'after', updatePipeline: true, ...sessOpt(session) }
  );
}

// Recomputes confirmedSeats from bookings: the source of truth if the counter ever drifts.
async function recountConfirmedSeats(departureId, { session = null } = {}) {
  const pipeline = [
    { $match: { departure: departureId, status: 'confirmed' } },
    { $group: { _id: null, seats: { $sum: '$seats' } } },
  ];
  const agg = session
    ? await Booking.aggregate(pipeline).session(session)
    : await Booking.aggregate(pipeline);
  const seats = agg[0]?.seats || 0;
  await TripDeparture.updateOne({ _id: departureId }, { $set: { confirmedSeats: seats } }, sessOpt(session));
  return seats;
}

// Atomically updates departure fields, capacity, and/or cancellation state while preserving
// the invariant: Available Seats = Total Capacity - Active Reserved Seats.
async function updateDepartureAtomic({ departureId, operatorId, setFields = {}, totalCapacity, cancelRequested = false, session = null }) {
  const exprs = [];
  if (totalCapacity !== undefined) {
    exprs.push({ $lte: [{ $subtract: ['$totalCapacity', '$seatsAvailable'] }, totalCapacity] });
  }
  if (cancelRequested) {
    exprs.push({ $eq: ['$seatsAvailable', '$totalCapacity'] });
  }
  const filter = {
    _id: departureId,
    ...(operatorId ? { operator: operatorId } : {}),
    ...(exprs.length ? { $expr: exprs.length === 1 ? exprs[0] : { $and: exprs } } : {}),
  };

  const update = totalCapacity !== undefined
    ? [{
      $set: {
        ...setFields,
        totalCapacity,
        seatsAvailable: { $subtract: [totalCapacity, { $subtract: ['$totalCapacity', '$seatsAvailable'] }] },
      },
    }]
    : { $set: setFields };

  return TripDeparture.findOneAndUpdate(filter, update, {
    returnDocument: 'after',
    runValidators: true,
    ...(totalCapacity !== undefined ? { updatePipeline: true } : {}),
    ...sessOpt(session),
  });
}

module.exports = {
  holdSeats,
  releaseSeats,
  adjustConfirmedSeats,
  recountConfirmedSeats,
  updateDepartureAtomic,
};
