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
