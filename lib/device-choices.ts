// Choices that live on this device alone and are never sent to the server (DEC-106): the server draws a page without knowing them. This
// script, run by the browser before the first paint, says what they are, so the style sheets hide what the member will not see
// ([data-undecided], app/globals.css) until the app's own code draws the choice. Nothing else reads it.
// The keys are written here, not imported from the code that keeps the choices: the server sees a client module's constants as references.

import { SHOW_TIME_ZONE } from '@/lib/show-calendar'

export const DEVICE_CHOICES_ID = 'device-choices'
export const SHOW_DENSITY_KEY = 'show-tracker-show-density'
export const SHOW_GROUPING_KEY = 'show-tracker-show-grouping'
export const MERCH_SORT_KEY = 'show-tracker-merch-sort'
export const SWIPE_HINT_KEY = 'show-tracker-notification-swipe-hint'
/** The day (yyyy-MM-dd, the shows' time zone) on which this device hid Home's On this day. */
export const ON_THIS_DAY_KEY = 'show-tracker-on-this-day-hidden'

export const DEVICE_CHOICES_SCRIPT = `(function(){try{
var el=document.getElementById(${JSON.stringify(DEVICE_CHOICES_ID)}),s=window.localStorage;
if(s.getItem(${JSON.stringify(SHOW_DENSITY_KEY)})==='compact'||s.getItem(${JSON.stringify(SHOW_GROUPING_KEY)})==='off')el.setAttribute('data-cards','other');
var m=s.getItem(${JSON.stringify(MERCH_SORT_KEY)});if(m&&m!=='newest')el.setAttribute('data-merch','other');
if(s.getItem(${JSON.stringify(SWIPE_HINT_KEY)})==='1')el.setAttribute('data-swipe-hint','seen');
var d=s.getItem(${JSON.stringify(ON_THIS_DAY_KEY)});if(d&&d===new Date().toLocaleDateString('sv-SE',{timeZone:${JSON.stringify(SHOW_TIME_ZONE)}}))el.setAttribute('data-memories','hidden');
}catch(e){}})();`
