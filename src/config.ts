// The web app URL is public by design (the browser calls it), so it is not a
// secret. VITE_ENDPOINT overrides it for local testing against a mock.
const DEPLOYED_ENDPOINT = '';

export const ENDPOINT: string = import.meta.env.VITE_ENDPOINT || DEPLOYED_ENDPOINT;
export const INSTAGRAM_URL = 'https://www.instagram.com/saii.wu/';
export const INSTAGRAM_HANDLE = '@saii.wu';
export const CLUB_EMAIL = 'contactsolutionsaii@gmail.com';
