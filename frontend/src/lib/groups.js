import api from './api';

let groupsCache = null;
let groupsExpiresAt = 0;
let groupsInFlight = null;

export function clearGroupsCache() {
  groupsCache = null;
  groupsExpiresAt = 0;
  groupsInFlight = null;
}

if (typeof window !== 'undefined') {
  window.addEventListener('travex:groups-read', clearGroupsCache);
}

// Groups the signed-in user can open, with unread counts (coalesced & cached briefly across Navbar/MyTrips/Booking).
export const getMyGroups = ({ force = false } = {}) => {
  const now = Date.now();
  if (!force && groupsCache && groupsExpiresAt > now) {
    return Promise.resolve(groupsCache);
  }
  if (!force && groupsInFlight) {
    return groupsInFlight;
  }
  const p = api.get('/groups/mine')
    .then((data) => {
      groupsCache = data;
      groupsExpiresAt = Date.now() + 8000;
      return data;
    })
    .finally(() => {
      groupsInFlight = null;
    });
  groupsInFlight = p;
  return p;
};
