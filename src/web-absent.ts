// metro.config.js puts this in place of modules a web build never runs: phone notifications, and Google maps or
// Microsoft sign-in when the build has no key for them. Their callers already check before use.
const absent = undefined;
export default absent;
