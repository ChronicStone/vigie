/** This machine, or one beside it: a name or a number that leads nowhere on the internet. */
const NEAR = /^(?:127(?:\.\d+){3}|10(?:\.\d+){3}|192\.168(?:\.\d+){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d+){2}|\[::1\]|\[f[cd][\da-f]{2}:.*\]|[^.[\]]+|.+\.(?:localhost|local|internal|test|lan))$/i;
export const isNear = (address: string) => {
  const url = URL.parse(address);
  return Boolean(url?.hostname && NEAR.test(url.hostname));
};
