/**
 * Settings for PMS & tDCS 2027. Code.gs is the standard KKU Event Scanner connector.
 * connect() fills the Config tab and makes the private access key. Run it once.
 */
function eventConfig_() {
  return {
    event_name: 'PMS & tDCS 2027',
    participants_sheet: 'Participants',
    log_sheet: 'Check-in log',
    id_column: 'RegID',
    name_column: 'Name',
    pin_column: 'PIN',
    id_prefix: 'TDCS',
    display_fields: 'Name, Affiliation, Ticket type, Workshop group, Diet',
    search_fields: 'Name, Phone, Email',
    tag_field: 'Ticket type',
    tag_colors: 'Lecture=#b3261e; Lecture + Workshop=#16834a',
    tag_labels: 'Lecture=ONLINE ONLY (Zoom), no place in the room',
    sessions: '12 Feb PMS, 13 Feb tDCS',
    items: 'Name tag, Documents, Food coupon',
    status_field: 'Payment',
    status_ok_values: 'Free, Inter-faculty, Paid, Waived'
  };
}

function connect() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss.getSheetByName('Config')) {
    var c = eventConfig_();
    Object.keys(c).forEach(function (k) { DEFAULT_CONFIG[k] = c[k]; });
    DEFAULT_CONFIG.access_key = Utilities.getUuid().replace(/-/g, '').slice(0, 20);
  }
  Logger.log(setup());
}
