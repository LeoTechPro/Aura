export const calls = [];
export const api = {
  async sendMessage(params) { calls.push(params); },
};
