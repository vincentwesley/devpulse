/* Pre-paint: JavaScript is on (CSS shows the no-JavaScript list only under .no-js), and the saved logo form (external, so the CSP script hash for the inline theme script stays valid). */
try { var logo = localStorage.getItem("logo-form"); if (logo === "short" || logo === "middle" || logo === "long") document.documentElement.setAttribute("data-logo", logo); } catch (e) {}
document.documentElement.classList.remove("no-js");

/* The hub's own script didn't load (a dropped connection, or this page is older than the last update): the placeholders would
   pulse for good, so hide them like without JavaScript and say what happened. Runs before that script is asked for. */
addEventListener("error", function (e) {
  var t = e.target;
  if (!t || t.tagName !== "SCRIPT" || t.type !== "module") return;
  var show = function () {
    var note = document.getElementById("offline"), v = document.querySelector("#verdict .verdict__t"), b = document.createElement("button"), m = document.createElement("span");
    document.documentElement.classList.add("no-js");
    if (v) v.textContent = "Not loaded";
    m.textContent = navigator.onLine === false ? "You're offline." : "The hub didn't load properly.";
    b.type = "button"; b.className = "offline__btn"; b.textContent = "Reload page";
    b.addEventListener("click", function () { location.reload(); });
    note.replaceChildren(m, b);
    note.hidden = false;
  };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", show); else show();
}, true);
