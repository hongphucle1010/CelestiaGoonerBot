// Vite's `?raw` import: the file's text as a string (used to load the SQL migration in tests).
declare module "*?raw" {
	const content: string;
	export default content;
}
