// Base URL configuration for Railway remote backend or local Vite proxy
export const API_BASE_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
