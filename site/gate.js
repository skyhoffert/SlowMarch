// Sends signed-out visitors to the sign-in page. This only steers people: every file on a static
// site is public, so anything that must stay private has to be protected in the database.
if (!localStorage.getItem("slowmarch-auth")) location.replace("../index.html");
