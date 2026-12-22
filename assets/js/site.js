// Schedule day tabs
document.querySelectorAll('.tabs button').forEach(function (b) {
  b.addEventListener('click', function () {
    document.querySelectorAll('.tabs button').forEach(function (x) {
      var on = x === b;
      x.setAttribute('aria-selected', on);
      document.getElementById('day-' + x.dataset.day).hidden = !on;
    });
  });
});

// The PMS and tDCS panels at the top open that day's schedule
document.querySelectorAll('.panel').forEach(function (p) {
  p.addEventListener('click', function () {
    document.querySelector('.tabs button[data-day="' + p.dataset.day + '"]').click();
  });
});

// Close the phone menu after a link is chosen
document.querySelectorAll('.menu a').forEach(function (a) {
  a.addEventListener('click', function () { a.closest('details').open = false; });
});
