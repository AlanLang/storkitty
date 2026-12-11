export const TOKEN_KEY = "token";
let revision = 0;

export const token = {
  revision: () => revision,
  set: (token: string) => {
    localStorage.setItem(TOKEN_KEY, token);
    revision += 1;
  },
  get: () => {
    return localStorage.getItem(TOKEN_KEY);
  },
  remove: () => {
    localStorage.removeItem(TOKEN_KEY);
    revision += 1;
  },
};
