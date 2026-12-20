import { randomUUID } from 'node:crypto';

export function createCareerPicker() {
  let pending;

  function finish(selection) {
    const { resolve } = pending;
    pending = undefined;
    resolve(selection);
  }

  return {
    current: () => pending?.request ?? null,
    request(careers, preferredIndex) {
      if (pending) throw new Error('Un choix de carrière est déjà ouvert.');
      return new Promise(resolve => {
        pending = { request: { token: randomUUID(), careers, preferredIndex }, resolve };
      });
    },
    answer(token, selection) {
      if (!pending || pending.request.token !== token) return false;
      const isCareer = Number.isInteger(selection) && selection >= 0 && selection < pending.request.careers.length;
      if (!isCareer && selection !== 'shared' && selection !== null) return false;
      finish(selection);
      return true;
    },
    cancel() {
      if (pending) finish(null);
    },
  };
}
