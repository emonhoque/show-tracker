# Changelog

All notable changes to Show Tracker will be documented in this file.

---

## [2.3.8] - Unreleased

One place to finish a show after it is over, and a reminder in Show Tracker before a presale starts. The update does not remove or change member data.

### Added
- **Presale reminders** — If you are Going or Maybe and have no ticket yet, Show Tracker reminds you up to 15 minutes before a presale starts. The reminder is in the Notification Center; for a push notification, turn on Presales in Settings, Notifications. The reminder in Discord stays as it is.

### Improved
- **After a show** — Review on Home opens one sheet with what is still open for that night: the sets you saw, your Set of the Night, what the ticket cost and merch. Everything is optional, and each answer is saved right away. Features you have hidden are not asked about.

---

## [2.3.7] - 2026-12-30

What you save is safer: no change overwrites somebody else's, nothing is added twice, and a tab never saves for the wrong person. Administrators can suspend an account, and whoever is suspended can appeal. The update does not remove or change member data.

### Improved
- **Two people edit the same show** — If somebody changed the same detail while your form was open, nothing is overwritten. You are told, what you typed stays, and you can load their changes.
- **Nothing twice** — If the connection drops while you add a show, a venue, a group, merchandise or a presale, saving again does not create a second one.
- **Shared devices** — When another member signs in, tabs that are still open reload before they can save anything. Signing out ends every tab of the browser and first asks about unsaved changes in any of them.
- **Appeals** — If your account was suspended, you can appeal from the sign-in page with a code sent to your email. The answer comes by email.

### For administrators and maintenance
- **Suspend and lift** — In Registration & Members, a full administrator can suspend a member with a reason. All of their sessions end at once, and a new sign-in is needed after the suspension is lifted. Full administrators cannot be suspended.
- **Appeals** — A new tab in Registration & Members shows the message, the decision it is about and its state. An answer is sent by email and does not lift anything by itself.
- **Members by status** — The list can show active, suspended and leaving members, and each row says which it is.
- **Password reset email** — A full administrator can send a member the usual email. Nobody sees a password or a link.
- **Deleting an account, not turned on yet** — A deletion is scheduled 14 days ahead by the member or a full administrator, can be stopped until then, and waits while an appeal is open. If the member is suspended meanwhile, it waits until an administrator has reviewed it. Until then the member can still download their data and the photos on their Journal cards. It is turned on after its security review. Until then "Remove member" works as before.
- **Connecting Google or Discord, not turned on yet** — With a code sent to your email, and only after you confirm whose account it is.
- **Audit log** — It also records suspensions, scheduled deletions, appeals and sent password emails.
- **Unused merchandise pictures** — They are listed for a later clean-up. No picture is deleted.
- **Suspensions and deletions survive a restored backup** — What was decided is also kept outside the database, in a private place, without names or email addresses. After a restored backup it is applied again. A second, separate place is set up before account deletion is turned on.

---

## [2.3.6] - 2026-12-30

Members can suggest corrections to shared records, and full administrators can give members access to parts of Administration. The update does not remove or change member data.

### Added
- **Suggest a correction** — The menu of every show, artist, venue and group lets you suggest a correction, also in the Shows list. Corrections to releases start from the artist. You get a notification when it is reviewed. Your corrections, in Settings, shows what is pending and what was reviewed. You can withdraw a correction while it is pending, and also right after sending it.
- **Your data when a feature is unavailable** — If the Journal or Studio is not available to you, you can still download and delete what you made there, in Settings, Account.

### Improved
- **Personal export** — It now includes the corrections you suggested and your administrative access.

### For administrators and maintenance
- **Access Management: Features** — Each of the 22 optional features is off, a preview for you, available to selected members or available to everyone; Explore can only be off or on. All of them are on one page, and each setting is changed in its row. Sign-in, shows, responses, accounts and administration are always available. The update keeps every feature as it was. Corrections start turned off.
- **Access Management: People** — Search for a member to see and change their administrative access, and to see which features are unavailable to them and why. Access by area shows who manages what.
- **Turning a feature off** — Its pages, its saving and its background work stop at once for everyone, except for a full administrator who previews it. Nothing a member made or chose is deleted, and everything returns with the feature. Notifications that would have been sent in the meantime are not sent later.
- **Changes are saved together** — Before anything is saved you see what changes, who gains or loses access, and which other features are affected. The changes are applied together or not at all. If someone else changed a setting in the meantime, you are told and nothing is overwritten.
- **Preview for me** — A preview now belongs to your account and works on every device where you are signed in. Nobody else sees it, and it ends when you are no longer a full administrator. Previews chosen before this version are not carried over.
- **Features within features** — Journal cards, ticket stubs and dream festivals belong to Studio, Festival Mode to Concert Day, and Help me choose to Top Picks. They are unavailable while the feature they belong to is, and keep their own settings.
- **One page for Studio** — The Journal's settings moved to Administration, Studio: photo storage, limits and deleted photos.
- **Administrative access for members** — A full administrator can let a member manage shows, artists, releases, venues, groups or secret badges. Merging, deleting and revoking are separate permissions. Groups that were ever a festival, and artists in someone's Top Picks, cannot be deleted this way. Members, registration, imports, time zones, the audit log and permanent deletion stay with full administrators.
- **Corrections** — One list shows what members suggested, with the current value beside the suggested one. Review opens the record with the suggestion filled in. Nothing changes until you save.
- **Audit log** — It shows which permission was used, and also records changes to festival branding and information, Concert Day details, other members' presales, permissions and full administrators.

---

## [2.3.5] - 2026-12-29

A place for what you make yourself: Studio. No member data is removed or changed by the update.

### Added
- **Ticket stubs** — After a show, take a whole ticket, choose one of 12 designs and a color, and tear it. For 15 seconds you can undo the tear. After that the stub keeps its show, its design and the number of your visit for good, also when the show is changed or deleted later. You can always write a new note on it.
- **Dream festivals** — Make up a festival: a name, one to four days, and up to 120 entries, with any artist as often as you like, back-to-back sets and labels, and a location if you like, at the top or the bottom of the poster. Drop one artist on another and they play back to back; drag a name out of the set to end that. It becomes one of 20 posters and saves itself while you work.
- **Studio** — One place in your profile for your Journal cards, ticket stubs and dream festivals, newest first. Only you can see what is in it. You can save or share a picture of each.

### Improved
- **Personal export** — Your ticket stubs and dream festivals are part of it.

### For administrators and maintenance
- **Studio, off until you turn it on** — In Administration, Studio, one switch shows it to every member, and "Preview for me" shows it to you alone. Both take effect at once, without a reload. It does not depend on the switch of the Journal. Turning it off hides it and deletes nothing.

---

## [2.3.4] - 2026-12-29

Plans change: a show can now be postponed, cancelled or moved, everybody who is coming hears about it, and nothing you saved is lost. No member data is removed or changed by the update.

### Added
- **Postponed, cancelled, new date** — A show says what happened to it wherever it appears, with its old day beside the new one. Your answer, ticket, guests, costs and Journal stay with it. If you said Going or Maybe you get one notice. A cancelled show that was still to come is urgent, and the reminders for the old day are taken back.
- **Can you still make it?** — After a show moves to another day, its page asks once whether you are still coming. Until you change it, your answer stays as it was.

### Improved
- **What counts** — A cancelled or postponed show counts for nothing: not for your attendance, badges, goals, Passport, Recap or statistics. Badges you already earned stay. If the show takes place after all, everything is back as it was, also a Set of the Night and a place in your Top Picks.
- **Calendar** — In your calendar the event moves with the show, is marked as cancelled, or stops blocking your time while a show waits for its new date.
- **Lists and search** — Cancelled shows are counted apart, "9 past shows, 1 cancelled", and search still finds them.
- **Reminders** — A reminder follows the show and your answer until it reaches you. It stays when the venue changes, and comes back when a show takes place after all or you are Going again.
- **When a service does not answer** — A page no longer waits without end for the sign-in service, and you stay signed in. A Journal photo that could not be sent says so after 20 seconds and can be sent again, without a second copy. A broken answer from Spotify or Songstats is no longer taken for "nothing there".
- **Help me choose** — In your Top Picks: two large choices side by side, the years as buttons, and your progress always in view. Answers you gave before are kept.
- **Back-to-back sets in Top Picks** — The picture of a set shows every artist who played it, up to four.

### For administrators and maintenance
- **Postpone, cancel, move, restore** — On the page of a show and in Show Management. For a show in the past you see first what it changes for members. Show Management has a filter for the status.
- **Ticket links** — Data Management lists links that cannot open, look wrong, may belong to an old date, or are missing. Show Management shows the reason on each row. Show Tracker opens none of these links itself.

---

## [2.3.3] - 2026-12-29

Your favorites get a place: the set of a night, Top Picks on your profile, and a card of your profile to share. No member data is removed or changed by the update.

### Added
- **Set of the Night** — On a past show or festival day you went to, tap the set you would go back for; tap it again to take your choice back. It can be a back-to-back set or a special set, and a festival has one choice per day. Everyone signed in sees who chose which set. A choice stays with that performance: when its set leaves the lineup, the choice waits, and it only comes back when it is without doubt the same set.
- **Top Picks** — Up to three favorite concerts, sets, festivals, artists, songs and albums on your profile, in your order. They stand in one bar that opens with a press. Concerts, sets and festivals come from what you attended. Artists, songs and albums may be any: search what Show Tracker has, or paste a Spotify link. Choosing an artist here follows nothing and notifies nobody. A choice that no longer holds, for example because you changed that you went, is hidden from others and explained to you.
- **Help me choose** — In the editor of your Top Picks: two of your nights at a time, and you say which was better, or that you cannot say. After ten answers it suggests three, and only what you accept goes into your Top Picks. The answers are private to you.
- **Profile card** — Save or share a picture of your profile, in three designs. You choose what is on it, everything you choose fits, and you see the picture first. Passport, goals and bucket list start switched off, a secret badge is never named, and a feature you have hidden is not offered.

### Improved
- **Going** — After you answer Going, nothing asks about guests anymore. You add guests on the show when you have some. With Spending on, the question about the ticket price stays as it was.
- **Personal export** — Your Sets of the Night, Top Picks and answers of Help me choose are part of it.

### For administrators and maintenance
- **Lighter on the server** — An answer from the database is let go as soon as it has been read, so a server that runs for long holds less memory.

---

## [2.3.2] - 2026-12-29

Smoother everyday use on a phone, ticket prices noted when you buy, and festivals with their own look and a timetable that is quicker to enter. No member data is removed or changed by the update.

### Added
- **What did the ticket cost?** — When you say that you have your ticket, or secure it later, you can note its price right there: an amount, free, or skip. It is saved as an ordinary private expense and never twice. You are asked only if you show Spending. A ticket may now be free, on a show and on a festival.
- **Festivals with their own look** — A festival can have a logo, a banner and a color for each stage. The colors fit your theme and give each stage's sets, label and filter a quiet surface of their own, in My day too; the stage's name always stays beside them, and a set you planned still stands out. A stage that is renamed gets its new name on every day of that festival edition and keeps its color; two stages are combined only after a question that names the sets that would overlap. A schedule that was already open while a stage was renamed is not saved over the new name; it asks to be reloaded.
- **Short breaks in a timetable** — An hour or more in which nothing is on, on any stage, is drawn as a short band that says how long it really is. "Full timeline" draws every hour again.

### Improved
- **My Shows** — A back-to-back set is one item, "A b2b B", with a link for each artist.
- **Artists Seen** — When an artist was added to a lineup later, the page names them and says whether they count for you. An artist you had left out stays left out when they are added again, and the page says so.
- **Recap** — Members with the same name can be told apart in the trend chart.
- **Tracked artists on a phone** — The streaming links stand under the name, away from the menu button.
- **Easier to hit and to see** — Switches, small buttons and filters take a tap over a larger area, and a switch that is on stands out in every theme.
- **Screen readers and keyboards** — Messages are read out also while a dialog is open, the keyboard keeps its place after one is closed, and shows stand under their month in the outline of the Shows list.

### Fixed
- **Scrolling a form** no longer opens a menu under your finger.
- **Holding a notification** opens its menu without selecting the text.
- **Edit artist** opens without raising the keyboard.

### For administrators and maintenance
- **Timetables** — Import a published timetable into the days of a festival: paste or open it, see how each set matches the day, lineup, stage and times that are there, and save only what you approve. Nothing is removed, and no artist is created. The schedule editor offers stages from a list, adds lineup acts one press at a time, renames a stage for all its sets and suggests end times.
- **Groups** — Add existing shows to a group from the group's page or right after creating it, with filters by date and group. Moving a show out of another group asks first and says what stays behind. Only administrators can change the group of an existing show; every member can still add new shows to a group.
- **Badges keep their date** — A correction of old shows no longer changes the date of a badge that was earned.
- **Not on Spotify** — Mark an artist as not being on Spotify, as you can for Apple Music and SoundCloud. The artist then leaves the lists of missing profiles.
- **Data Management** — The checks separate what needs attention from what is only for information, and open the shows, venues or artists they mean. New: start times and venue names that do not fit, and venues without a time zone, location or address.
- **Links that count what they show** — Every link of Data Management opens its list with the filter on, and the list names the filters that are on, each with a button to remove it. A show in the recycling bin no longer counts as use of a venue, group or artist.
- **Region of a venue** — A state or province written out, like "Montréal, Québec", now suggests the region too.
- **Import reviews** — The old and the new value stand under each other as Before and After, and every show carries its date. Dates and times are written as everywhere in the app, a consequence carries a warning sign, and one step approves the changes that have none. The page says how an added artist is credited. The first step of the AI Importer is now called Matches. For a past show it says that the lineup was not compared, and where to correct it.
- **Audit Log** — An opened entry has one clear block for each record, with its date, and shows what an import counted at a glance.

---

## [2.3.1] - 2026-12-28

Corrections by file: what Edit Show can change for one show, an administrator can now change for many, after seeing what it means for members. No member data is removed or changed by the update.

### For administrators and maintenance
- **Correct shows with a file** — A CSV or JSON file under Import can change titles, dates and start times, venues and the lineups of past shows. Each kind of change has its own section with the old and the new value, warnings and its own approval. Empty cells and missing rows change nothing.
- **What changes for members** — Before such changes are saved, the page says which figures, goals and badges they affect, and for how many members. Attendance, expenses, reviews and Journal cards stay as they are. Earned badges stay, with their dates. A badge that only the correction makes possible waits for your answer in Venues.
- **Artists added to past shows** — An added artist counts as seen for everyone who was Going, in Edit Show and in a file alike. That includes members who had already chosen their artists of that show: the added one is selected and marked New in Artists Seen, where they can deselect it, or save to confirm it. Their other choices stay, and an artist they had deselected stays deselected, also when a correction takes the artist off the lineup and adds them again. Edit Show now also shows an administrator what the addition changes for members before it is saved.
- **A show package corrects too** — Under Import, a package can be compared with the shows that exist already, past ones included. Each show is found by its title and date, and artists on record are linked by name. The AI Importer remains the way for new shows.
- **Drag and drop** — Drop a file on Import, or a package on the AI Importer. A file dropped beside the area no longer opens in the browser.
- **Venue names on shows** — One button lists every show whose venue name differs from the name of its venue today. A show may keep the name of that night: only what you approve is changed.
- **Time zone from the place** — The suggestion for a venue uses its city, region, country and coordinates, in every country. It asks when a place could be two, and never chooses for you.
- **Coordinates** — Any valid coordinates are accepted, also with few decimals; a rough point gets a warning. Say whether they mark the entrance or the venue as a whole.
- **Clearer questions about start times** — Two answers that would save the same are no longer asked about, and the others say what each of them changes.
- **Messages that help** — What a file cannot change is listed with its row, its show or venue, the field, and what to do about it.

---

## [2.3.0] - 2026-12-28

Your own concert journal: a card for each show you went to, with your photos and words. It is private, optional, and stays hidden until an administrator turns it on. No member data is removed or changed.

### Added
- **Journal** — Make a card for a night: choose the show, add photos or none, and pick one of 14 designs. Move and crop your photos, write in several fonts, and add papers, stickers and the venue's Passport stamp. Every saved card opens again and can be changed.
- **The back of a card** — Room for longer words, on no picture you save.
- **Wall and Crate** — All your cards side by side on a wall, or one behind the other in a crate. Your choice is kept with your account.
- **Your night** — The page of a show you went to leads to your card for it, or to a new one.
- **Yours to keep** — Save a card as a picture, or all pictures of a year in one file. Cards are part of the export of your data, and a card stays with you when its show is deleted.
- **Nothing lost on the way** — An unfinished card stays on your device with all its photos, also without a connection, until you save it. Signing out warns you first.
- **Yours alone** — Nobody else sees your cards, photos or notes, administrators included. Each member has room for 250 MB of photos. When it is full, words and layout can still be changed.

### For administrators and maintenance
- **Journal, off until you turn it on** — In Administration, Journal, one switch shows it to every member, and "Preview for me" shows it to you alone. Turning it off hides it and deletes nothing.
- **Storage** — The same page shows how much space all Journals take together and whether the daily clean-up ran, and sets the limit for each member. It shows no member, card or photo. It warns from 70 percent of the store on; from 90 percent new photos are refused and cards stay editable.
- **Backups** hold the photos of the Journal and check them, and a restore brings them back.

---

## [2.2.7] - 2026-12-27

New shows announce themselves, a show is in your calendar from its card, and controls are easier to read in every theme. No member data is removed or changed.

### Added
- **New shows** — The Notification Center tells you within minutes when somebody adds a show. An import is one notification, and shows added one after another are gathered. You hear nothing about a show you added or already answered. Push is off for it until you turn it on, and the whole kind can be switched off in Settings, Notifications.
- **Add to calendar from the card** — The menu of a show card adds that one show to your calendar, as the show page does. Beneath it stands the subscription, which keeps every show you answer up to date.
- **What your ticket cost** — After you have said how a show was, one question asks for the price of your ticket. It is optional and private, can be put away, and does not come when a ticket is already in your expenses.
- **Title suggestions for tours in parts** — The suggested title recognizes numbered tours, parts and editions. It stays a suggestion; no title changes by itself.

### Changed
- **Welcome** — The last of the five steps lets new members choose the optional features they want to see. Everything can be changed later in Settings, Features. Getting started offers the calendar subscription.
- **Tabs and switches between views** — The selected one has a fine edge in the color of the theme, and slides to the next one when you choose it. With reduced motion it changes at once.
- **Easier to see** — Outlined buttons have the same edge as fields, a switch that is off has a visible outline, and Crimson has slightly stronger lines.
- **Calendar entries abroad** name the country of the venue.

### For administrators and maintenance
- **Lists in Administration** lie on their own surface, apart from the page.
- The database can hand the music bot an Apple Music link that is found after a release was announced in Discord, so the bot can add it to its message. The announcement never waits for it. Nothing changes in Discord until the bot itself is updated.

---

## [2.2.6] - 2026-12-27

Your own maps and music apps, Recap posters to choose from, and dates that are the venue's own. Guides for venues are ready and stay hidden until an administrator turns them on. No member data is removed, and no show or badge changes by itself.

### Added
- **Your maps and music** — Directions open in the maps app you choose. In Settings, Features, you choose your maps service and your music service; the other ones stay within reach.
- **Choose your Recap posters** — A gallery with the posters and the names of your shows, instead of the row of small pictures. Your choice is kept with your account for each Recap.
- **Undo on the Bucket list** — An artist removed by mistake comes back with the day you listed them.

### Changed
- **Opening the app** — A slow start of the server no longer leaves you on Saved shows although you are online. The full app opens by itself as soon as it can be reached, unless you are already using the saved page. Without a connection, your saved shows open as before.
- **The day at the venue** — My Shows, Recap, Replay, badges and goals count a show on its date at the venue. A venue without a time zone is read as Eastern time, as before. A badge you have stays, with its date. Reminders, calendars and what counts as past still go by the exact moment.
- **Tally on your pictures** — The Tally mark is slightly larger on show pictures and Recap pictures, and on the pictures made for shows without a poster.
- **Forms** — In several forms the field at fault is named and gets the focus, and screen readers hear a message once instead of twice.

### For administrators and maintenance
- **Administration on a computer** opens on Shows, the first page of its menu.
- **Venue guides, off until you turn them on** — In Administration, Venues, Guides, one switch shows the detailed guides to every member: on the venue page, in Concert Day and in Festival Mode. It starts off, and members then see the address and directions as before, with no trace of a guide. "Preview for me" shows them to you alone, and the page says how complete they are. Everything can be written, looked up, imported and exported while they are off, and nothing is lost by switching.
- **What a guide shows** — How to get there by transit, by car or on foot, one way at a time, from the nearest station or car park with its minutes. Then the entrance, bags, accessibility and official pages, with the day they were last checked.
- **Venue guide** — Coordinates with their source, stations, parking, entry and official pages can be written for each venue, or filled in with a file in Import & Export. Venues without a point, without a guide or with a doubtful point have lists of their own.
- **Time zone of a venue with shows** — It changes only together with the start times of its shows, after a preview that says which dates, badges and goals change. A badge that only a corrected date makes possible waits for an administrator's yes.
- **Find nearby** — In the venue guide, the stations and parking around a venue can be looked up, with the minutes on foot. You choose what to add and save it; nothing is looked up when a member opens the page. The places come from openrouteservice by HeiGIT (free plan, OpenStreetMap data) and are named as such. It needs `OPENROUTESERVICE_API_KEY` on the server; without it, or when the service does not answer, places are written by hand.
- A venue read as Eastern time can be given Eastern time with a short confirmation, once the server has checked that no date, badge or goal changes.
- `scripts/venue-dates-dry-run.mjs` lists what the new date rule would change. It only reads; with `--store-holds`, on the day of the release, it also stores the list of badges that wait and of badge dates that stay.
- Database changes: five new migrations, `20270109000000_show_dates_at_the_venue.sql`, `20270109000100_venue_dates_corrected_together.sql`, `20270109000200_venue_place_and_guide.sql`, `20270109000300_member_choices.sql` and `20270109000400_venue_guides_switch.sql`, to be applied after those of 2.2.5 and before the application is deployed.

## [2.2.5] - 2026-12-27

One new form for adding and editing shows, a copy of your own data to keep, and Import & Export for administrators. No existing member data is removed.

### Added
- **Set times in the show form** — Each artist in the lineup can have a start and an end. They are saved to the show's timetable; doors and stages are still changed there. If the show moves to another day or time, its sets move with it.
- **Your data** — In Settings, Account, you can download a copy of everything that is yours: your profile, shows, artists you saw, expenses, merch, badges, Passport, goals, bucket list and settings. Choose a page to read, spreadsheets, or JSON for other programs. If you signed in a while ago, you are asked to sign in again first. Nobody else can download your data, administrators included.
- **New venues with their place** — When you add a venue that is missing, you can give its state or region, country and time zone.

### Changed
- **Add show and Edit show** — One new form, full screen on a phone, with everything on one page: poster and title, date and venue, lineup, tickets, presale, notes. What is wrong is said beside the field. The venue is one field, with its city and time zone below it.
- **All or nothing** — A show, its lineup, set times and presale are saved together. If one part cannot be saved, nothing is, and what you typed stays.
- **Fields stand out** — Text fields, lists and date and time fields are set apart from the page behind them, in every theme, light and dark, everywhere in the app. Date and time fields keep their size on an iPhone.
- **Settings, Appearance** — On a phone, the themes and Light, Dark and System now use the full width of the tile, and the three are named again.
- **Venue time everywhere** — Dates and times of a show are always the venue's own. Where an older import left two different start times, Edit show asks which one is right. Nothing is corrected by itself.

### For administrators and maintenance
- **Import & Export** — The Bulk Import page is now Import & Export, with four views.
  - **AI Importer** — The importer for show packages, with the same show form as everywhere else. A package can now carry set times, doors, groups, links and presales. Presales are off until you choose them, and the review says what would be announced in Discord. Your review is kept in this browser, so a reload does not lose it. Older packages still work; their times are read as Eastern time.
  - **One kit for the assistant** — Everything an AI assistant needs to prepare a package is one download: the instructions, the format, the venues as they are that day, and an example with posters. A short sentence to send with it can be copied. A kit opened by mistake is recognized and not imported.
  - **Export** — Artists, venues, groups, release links and shows as CSV or JSON, with the fields and filters you choose.
  - **Import** — An exported file can be filled in elsewhere and imported again. Records are found by their id. Empty fields are filled in; every replaced value and every cleared field needs your approval; what is missing from a file is never deleted. The time zone of a venue that exists stays as it is; a new venue gets its own. If something changed in the meantime, nothing is saved.
  - **History** — Who imported or exported what, and when. Files are not kept.
  - On a computer, all four views use the full width of the page, with lists in one frame as in the rest of Administration.
- **Administration on a computer** — It opens on its first page at once, with its menu in place. The list made for phones no longer appears for a moment.
- "Export JSON" has left the menu of a show; choose the show in Export instead.
- Database changes: five new migrations, `20270108000000_save_show_with_details.sql`, `20270108000100_venue_place_on_creation.sql`, `20270108000200_data_transfers.sql`, `20270108000300_run_show_package.sql` and `20270108000400_personal_export_limit.sql`, to be applied before the application is deployed. The application does not work without them; the previous version works with all five.

---

## [2.2.4] - 2026-12-26

A new My Shows, Merch and Settings, features you can hide, the weather for your next show, a look back at this day in earlier years, and artist pictures that keep up with Spotify. No existing member data is removed.

### Added
- **Hide what you don't use** — In Settings, Features, you can hide Spending, Merch, Goals and the Bucket list. A hidden feature disappears everywhere in the app, and nothing is deleted: turn it on again and everything is back. Badges you earned stay. While the Bucket list is hidden, its alerts are paused. Everything is shown until you hide it.
- **Spending** — What your shows cost has a page of its own in your Profile, by year and all time, including shows you paid for and did not go to.
- **Show day weather** — The page of a show has the forecast for its hours from about six days before: the temperature, the chance of rain or snow, and strong wind. It comes from the National Weather Service in the United States and from Pirate Weather everywhere else.
- **On this day** — On the date of a show you went to in an earlier year, Home shows it under your next show: how long ago, where, and who else went. You can hide it for the day. There is no notification, and on other days nothing appears.
- **Title suggestions** — When you add a show or change its title, Show Tracker can suggest the usual way of writing it, such as "Artist: Tour Name (Night 1)". Your title stays as you wrote it unless you choose "Use this title". Shows that already exist are not changed.
- **Check one artist for new releases** — The page of a tracked artist has a button beside Recent releases that asks Spotify for that artist alone.
- **Shows without RSVPs** — Show Management finds the shows nobody answered, and those among them from more than a year ago. The filters only find shows; nothing is archived or deleted.

### Changed
- **My Shows** — My Shows is now the story of your nights: every show you are going to or thinking about, then the nights you went to, year by year, each with a note from your own history, such as "Would be your first time seeing Hollow Coast". Coming up can be folded away. Amounts are on the Spending page and with each show.
- **Merch by artist** — Your collection stands on shelves, one for each artist you have several things from, with everyone else together at the end. Tap an artist's picture at the top to see only their merch. An item opens to look at, with its pictures, show and notes, and Edit is there when you need it.
- **Settings at a glance** — Settings opens on a board that shows what is set now. Change your theme, light or dark, offline saving and your calendar right there; everything else is one tap away. Installing the app, the welcome tour and the version are in This app, together with offline saving.
- **Administration** — Administration is a place of its own: its heading and its menu show administration only, and Back leads to Settings from any of its pages.
- **Show cards** — Cards for shows, tours and festivals stand out from the page, with a soft shadow in light mode and a lighter surface in dark mode. Opened cards and the shows inside a tour are easier to tell apart. Sizes and layout are the same.
- **Member pages** — A member's page shows their featured badges, the six they earned last and how many they have in all. "Show all" opens the rest.
- **Artist pictures** — An artist's Spotify picture is read again about once a week, so a new one appears by itself. A picture somebody uploaded stays, and so does the name.
- **People filter** — Two members with the same name are told apart, in the People filter of Shows.
- **Venue country** — A venue can be in any country or territory. Before, the list had 43.
- **Artist pages** — Spotify, Apple Music and SoundCloud are the same plain logos on every artist page.

### Fixed
- The Spotify, Apple Music and SoundCloud logos are the real ones, everywhere they appear.
- **Editing merch** — An item can no longer lose its pictures when a save is interrupted, and a change that is refused is refused as a whole. If your pictures cannot be loaded, the app says so.

### For administrators and maintenance
- Database changes: three new migrations, `20270107000000_shows_without_rsvps.sql`, `20270107000100_artist_picture_refresh.sql` and `20270107000200_feature_visibility.sql`, to be applied before the application is deployed. The application does not work properly without the last one; the previous version works with all three.
- A new scheduled job, `/api/cron/artist-pictures`, once a day. It runs only after its schedule has been created on the database; without it, artist pictures stay as they are. Its last run is in Integrations & Jobs.
- A new optional server-only variable, `PIRATE_WEATHER_API_KEY`, for the forecast of shows outside the United States. Without it, those shows have no forecast and nothing else changes. Never set it in the Demo.

---

## [2.2.3] - 2026-12-25

New Passport stamps, one for each venue, and three counts that now agree on every page. No existing member data is removed.

### Added
- **New Passport stamps** — 102 new designs, from cassettes and festival tents to boarding passes. Every venue has a design of its own and keeps it, and everyone who has been there has the same stamp. The stamps you have now change once with this release.
- **A stamp for each venue** — Administrators can choose the stamp of a venue in its edit window, from previews with the venue's name. A design another venue has is swapped with that venue.
- **All stamps on one page** — Venue Management has a Stamps view: every venue with its stamp, a search by venue, city or stamp, and a change or swap without opening each venue.

### Changed
- **Upcoming venues** — A venue you have not been to yet shows a dotted outline in the shape of its own stamp.
- **Venue pages** — "People who visited" now counts names from the earlier version of Show Tracker that nobody has claimed yet, as artist pages do.

### Fixed
- Festival days are days: two shows at a festival on the same day count as one, on Home and in Recap as on the group page.
- Goals and badges count the same cities as the Passport. A show whose venue is not known yet counts for no city. Badges you have earned stay.

### For administrators and maintenance
- Database change: one new migration, `20270106000000_venue_stamp_design.sql`, to be applied before the application is deployed. The application does not work without it.
- The concurrency checks of the real sign-in suite wait for the database instead of a fixed time.

---

## [2.2.2] - 2026-12-25

A few visible corrections, and one shared answer in many places where the code had several. No existing member data is removed.

### Changed
- **Calendar entries** — A show in your calendar ends when its set times do. Without set times it ends four hours after the start. The subscribed calendar follows the same rule, and you can still choose another length when you add a single show.
- **Show image** — The image comes in portrait only. Its window has one row of buttons, and the preview fits the picture.
- **The mark on your images** — Show images and Recap pictures carry the small Tally mark alone. The "Show Tracker" name, and the switch for it that came with 2.2.1, are gone.
- **Zoom** — Release covers and the posters on expense cards open in the same viewer as other posters, with zoom.

### Fixed
- Artist lists count shows. An artist with two sets at one show was counted twice.
- A group counts a city once when it is written in two ways, such as "Boston" and "Boston, MA".
- Tracking an artist says what went wrong when Spotify does not answer.
- A page or an upload no longer waits without end when the database, Spotify or the picture store does not answer.

### For administrators and maintenance
- Integrations & Jobs shows the runs of both scheduled jobs in one list, with what a run did and which step failed.
- Database change: one new migration, `20270105000000_calendar_feed_timetable.sql`, to be applied before the application is deployed.
- Bulk Import makes large posters smaller with the same quality as other uploads.
- When a show starts and ends, how shows and places are counted, and how pictures are checked, made smaller and drawn each have one definition, with tests that compare the pages with each other.
- The unused notice from the web application to the retired Discord bot is removed.

---

## [2.2.1] - 2026-12-25

Corrections after 2.2.0, and a few small additions. No existing member data is removed.

### Added
- **All your stamps, pressed** — The first time you open the Passport, every stamp is pressed as you turn to its page. What you have seen pressed is now remembered on your account, so it happens once, on whichever device. If you opened the Passport in 2.2.0, you see it once more.
- **The name on your images** — A switch in the show image and Recap windows leaves "Show Tracker" off what you export. The small mark stays. The choice is saved on your account.
- **Not on a service** — An administrator can mark an artist as not on Apple Music or not on SoundCloud, so the artist is no longer listed as missing that link. The mark can be taken back.

### Changed
- **Invitations when signed in** — Opening an invitation or sign-up link while signed in goes to Home. The invitation is not used; sign out to open it.
- **Music** — A week's count covers the whole week, and tracking artists is suggested only when you track none.
- **Apple Music links** — A new release that is not on Apple Music yet is looked up again after about 1 and 6 hours, then daily as before.
- **Badges** — The button after a new badge reads "Put in drawer".
- **Linking an artist** — Choosing Spotify, Apple Music or SoundCloud now changes what is in the window, with a way back, instead of opening a window on top of it. Names stay whole on a small screen.

### Fixed
- A poster's color no longer appears after a flash of the theme color.
- The current-time line in Concert Day and Festival Mode can be seen across the set that is on.
- The installed iPhone app no longer zooms when you pinch or double-tap ordinary content. Posters, pictures and the Passport still zoom, and so does the website in a browser.
- Saving content on the device saves pages again from the first one, clears them in every open tab, and keeps saved pictures when two clean-ups overlap.
- A page that needs a connection opens by itself when the connection is back.
- Saved shows keep the venue's time zone.
- When the sign-in service cannot be reached, the app says so instead of treating you as signed out.
- A bucket list alert is sent once, also after you delete the notification. The limit of 200 artists holds.
- A notification no longer prevents an administrator from removing a member.
- "Send a test" notification says what reached your devices.
- Merchandise lists and searches your whole collection, not only the newest 50 items.
- A festival color you may not remove is now refused instead of reported as removed.
- Spacing of the pressed state on Profile, and of the Manage button on the calendar sync card, which no longer shows an icon while sync is on.
- Spotify no longer answers "no artist with that ID" when the request failed for another reason.

### Security and privacy
- Camera data, such as location, is removed from new posters and merchandise photos.
- The privacy policy names what was added since 2.1 and says what happens to camera data.

### For administrators and maintenance
- Database changes: seven new migrations, `20270104000000` to `20270104000600`, to be applied before the application is deployed.
- A duplicate database index is removed and old job history is trimmed monthly.
- A dependency with a published advisory is updated.
- Pages read directories and statistics with fewer wasted requests.

---

## [2.2.0] - 2026-12-25

Your whole concert history, in better shape: a Concert Passport, personal goals and a bucket list, and new designs for most pages. Joining is shorter, administration is simpler, and the app loads faster. No existing member data is removed.

### Added

**Your concert life**
- **Concert Passport** — A booklet in Profile with a stamp for every venue you attended, drawn from its name, city and the date of your first visit. Each city has its own pages, a stamp opens its shows, and a plain list is one tap away. A venue you only plan to visit is an outline until you have been there.
- **Goals** — Set private goals for a year, for your own dates or for all time: shows, artists, new artists, new venues, cities, festivals, artists from your bucket list, or one artist. A goal is drawn from the posters, faces and places that counted, and says what your coming shows would add. Reaching one has one celebration.
- **Bucket list** — A private list of artists you want to see. Those with a date come first, and once you have seen one, the list keeps the night. You can ask to be told when a listed artist is announced; this is off until you turn it on.
- **Around the World** — Badges for shows in 2, 3, 4 and 5 countries, from Border Crossing to Mr. Worldwide. A venue counts once an administrator has set its country.
- **Badges by year** — See your badges by the year you earned them.
- **Marking past shows** — Mark attendance lists the past shows you have not answered. Tick the ones you went to and mark them together, then say who you saw.

**Joining**
- **Invitations that explain themselves** — An invitation page says who invited you and for which address. An expired, used or withdrawn link says so before you fill anything in. An account whose email was never confirmed can be finished from its own invitation.
- **Codes in emails** — The confirmation and password reset emails carry a six-digit code beside the link, so you can finish on the page where you started. A code confirms an address or sets a new password. It never signs anyone in by itself.
- **Getting started** — A new member's Home offers the first few things to do.
- **Your sign-in email** — Change it in Settings, after a sign-in within the last 30 minutes.

**Shows, festivals and groups**
- **Festival information** — Maps, transport, facilities, policies and announcements inside Festival Mode, and a color for each festival.
- **Festival reminders** — A reminder before the sets you planned, as early as you choose. It needs scheduled notifications.
- **Months on the Shows page** — Upcoming and Past have month headings that say how many shows a month holds and how many are yours. On Upcoming, a line of months goes straight to any of them.
- **Share a group** — A tour or festival has a Share button.

**For administrators**
- **Venue regions and countries** — Optional, never guessed, and set by an administrator. A Missing details view lists venues without a location, street address, time zone or artwork.
- **Artist popularity** — An optional import of Spotify monthly listeners through Songstats, at most 18 requests a day. It only orders artists of equal standing on the Festival Lineup artwork. Without a key it is disabled.
- **Explore** — A set of guides to the app, **switched off by default**. An administrator can turn it on in Administration.

### Changed

**Designs**
- **Home** — Your next show leads the page: how soon it is, who else is going, your ticket, and the one thing to do next, on a color taken from the poster. Your other plans, goals, figures and latest badges follow. Without plans, Home shows the community's next three shows.
- **Shows** — One action bar on each card: your answer, the ticket link, calendar and image. On phones the list starts higher; on wide screens the date stands beside the poster. Search and the answer filter on Past cover your whole history.
- **Show page** — One header holds the night: poster, date and countdown, venue, your answer, your ticket, the lineup and who is going. A festival day has the festival's other days one tap away. After the show, the lineup marks who you saw, only for you.
- **Artist and venue pages** — Each opens on your own history in one sentence ("You've seen Night Bureau 23 times"), then your first, latest and next show. An artist page adds your goal or bucket list; a venue page wears your Passport stamp.
- **Group pages** — A tour or festival opens with what you did, then who is going to which date. A festival shows its current year, with each earlier year in one closed row.
- **Profile** — On phones it opens on your name, your lifetime figures, now with sets, and a list of your sections, above My Shows. Wider screens keep the tabs. Settings opens from the account menu or the gear beside your name.
- **Community profiles** — Another member's page opens with what you share: your shows together, the next plans you both have, and artists you have both seen. Past shows are a wall of posters by year.
- **Badges** — Your medals lie in a cabinet with a drawer for each kind. Tap a medal to turn it over. A new one is revealed on the full screen, once, the next time you open Badges.
- **Recap** — The page reads as your year in posters, month by month, and All time by year. Highlights name everyone in a tie. Every year's story plays in its own colors, and its last slide fits the screen. A year's badges count the highest tier of each track, everywhere.
- **Recap images** — My Festival Lineup is billed like a festival, larger the more often you saw an artist. Year in Numbers uses the whole page.
- **Shows without a poster** — The generated artwork has a title you can read, also in shared images.
- **Signing in and setup** — New sign-in pages, one setup screen in place of several, and a welcome of five short steps you can try out.
- **Settings** — On phones every Settings and Administration page has the same title bar with a way back.
- **Offline settings** — "Save content on this device" now covers the pages and pictures you opened recently too, for up to 7 or 30 days. Without a connection, such a page says how old it is.
- **Installed app** — It no longer shows the website's footer. The iPhone's status bar takes the color of the page, in every theme.

**Behavior**
- **Moving between pages** — On phones and tablets a page moves in a short way from the side. If it takes longer than a moment, a thin line under the top bar shows that it is on its way. With Reduce Motion, pages stand still.
- **Notification Center** — Swipe, or press and hold, to mark read or dismiss, with Undo.
- **Signing out** — It asks first and ends the session on this device only. The shows, pages and pictures kept there are removed.
- **My Shows** — Every upcoming show is listed whichever year you choose. Expenses for a whole festival are inside the festival's days.
- **Show menu** — The same four groups everywhere. Duplicate asks before it adds a show for everyone.
- **Start times** — New shows offer every half hour. A show that starts between them keeps its own time.
- **Dates at the venue** — A Passport stamp, a shared image and copied text give the day and time at the venue, also for a late show in another time zone.
- **Locations** — A venue in the United States reads as city and state, any other as city and country.

**Administration**
- **One layout** — Shows, Artists, Releases, Venues and Groups share one compact design, and all pages follow Settings.
- **Streaming profiles** — One dialog links, changes and removes an artist's Spotify, Apple Music and SoundCloud profiles. Artist Management has a tab for each.
- **Integrations & Jobs** — The overview says what needs a look, with one line for each service. All Apple Music matching is here.
- **Data Management** — Only real problems are listed: a show without a headliner is not one, and an artist needs a link only when all three are missing.
- **Merging accounts and removing members** — Both include goals and bucket lists.

### Fixed

- **Shows under way** — A show left Home the moment it started. It now stays until its Concert Day or Festival Mode closes.
- **Going back** — A list returns to the place you left, with its search, filters and year. The link at the top of a page names where it leads.
- **Keeping your place** — Saving, deleting or refreshing no longer sends you to the top of Shows, My Shows or Merch.
- **Unsaved text** — Forms, notes and set times ask before they drop what you typed.
- **Without a connection** — Messages say what did not work, forms keep what you typed, and signing out says that it did not work and keeps your saved shows.
- **Saving** — Two quick changes in Settings are both kept. A choice that cannot be saved says so and goes back.
- **Edit show** — A show that starts at half past shows its own time instead of an empty field.
- **Merch** — A linked show fills in its own day, not the day after.
- **Expenses on phones** — Remove can be pressed while amounts are hidden, and a typed amount can be read.
- **Posters** — A tap outside an enlarged poster closes it.
- **Calendar** — The whole row opens its show.
- **Festival timetable** — The hour lines stand at their hours, long festivals fit a phone, and each set names its stage while several are shown.
- **Saved shows offline** — A show that is over is under Earlier.
- **Music** — Add artist works again after Spotify was unavailable once.
- **Audit Log** — An entry names what it changed.
- **Bulk Import** — Leaving the page asks before it drops your decisions, and a package that cannot be read says what to change.
- **Readable and reachable** — Stronger text in several themes, visible date icons in dark mode, keyboard focus that stays where you are, nothing under the notch of a phone held sideways, and nothing that moves with Reduce Motion on.

### Security

- **Staying signed in** — When the sign-in service was busy, a member could be signed out and lose the shows saved on the device. The app now asks again and keeps the session. A session that was really ended still ends at once.
- **Changing the sign-in email** — It needs a recent sign-in with a password or a provider.

### Performance

- **Moving around is quicker** — A page you opened before comes back at once and is refreshed behind. This covers Home, Shows, shows, artists, venues, groups, Music, Profile, Recap, Badges and your lists. Money, your merch list, notifications, search and other members' pages always wait for the server, and so does the first page after the app was closed. Your ticket status, and the names of some merch items, are part of pages that are kept on the device.
- **Pages open with their content** — On phones, the first screen comes with the page instead of after it. Long lists draw what you see first.
- **Fewer trips to the database** — A page's data is read together: shows arrive with their lineup, people and venue. Searching past shows takes one call, and a community profile reads one year at a time.
- **Quicker taps** — A page is asked for when your finger lands on the link.
- **Lighter badges** — Smaller medal pictures, kept on the phone, and a smoother reveal.

### Technical

- Eighteen database migrations, `20261229100000` to `20270102000000`. Apply all of them **before** this version of the app; version 2.1.8 keeps running on the new schema.
- In Supabase Auth, set the email code length to 6 and install the updated **Confirm sign up** and **Reset password** templates before you deploy ([instructions](supabase/templates/README.md)).
- New optional server-only variable: `SONGSTATS_API_KEY`. No new dependency and no new scheduled job.

---

## [2.1.8] - 2026-12-23

A second fix for uploading photos from an iPhone. No migration.

### Fixed
- **Uploads from an iPhone** — Recent iOS versions could send an empty request instead of the chosen photo, whatever its size, when the app was installed. Posters, artwork and merchandise photos are now read by the page before they are sent, and the app's background worker no longer handles uploads.
- **A misleading message** — An image that did not arrive was reported as too large. The message now says that it did not arrive.

---

## [2.1.7] - 2026-12-22

A fix for uploading photos from an iPhone. No migration.

### Fixed
- **Photos from an iPhone** — Posters and artist, venue and group artwork can be uploaded from an iPhone's photo library. The picker used to take the original HEIC photo, which cannot be uploaded; the iPhone now converts it to JPEG first.
- **Large photos** — Posters, artwork and merchandise photos can be up to 20 MB before they are resized, up from 10 MB, because a converted iPhone photo is several times larger than the original. Resizing uses much less memory on phones, also for profile photos.

### Technical
- The upload stays at most 4 MB, below the hosting platform's request limit, and the server's checks are unchanged.

---

## [2.1.6] - 2026-12-20

A visual refinement release. No migration, no new feature and nothing removed: every preference, control, statistic and section is where it was.

### Changed
- **Home** — A quiet "Welcome back, Name" replaces the greeting. The next show is a flat hero with a plain countdown. Coming up is a dated agenda (month, day, weekday, a poster thumbnail and the time), with the year as a group label only when the list crosses years. Your activity is four equal figures (Shows attended, Sets seen, Unique artists, Badges earned), with "Including N festival days" under Shows attended and the counting explanations behind an info button. Recent badges are a showcase and New music a cover grid; on phones both are flat rows.
- **Shows list** — The Detailed/Compact switch sits on the results-count line. Cards are tighter, with a 170 px poster; dates read "Thu, Dec 31 · 9:00 PM" in the accent colour. Lineup names have no fills: headliners lead, support follows, local support recedes, and back-to-back pairs read as one billing. Going, Maybe and Not going are one full-width segmented control that keeps each choice's colour. Tour and festival rows are calmer. On phones the Calendar action on the show page is an icon.
- **Settings** — Each category is a page, not a card inside one. The list on a phone describes what is saved now. Username and Bio are rows you tap to edit; Account puts App before the Welcome tour; Privacy, Legal, Appearance, Calendar and Offline read as flat rows with one hairline between groups. The outdated "Coming soon" notice is removed.
- **Account menu** — Your username under your name, the current theme beside Appearance, the unread count on Notifications and slightly tighter rows. The "My profile" row is gone; your name opens your community profile.
- **Artist, venue, member, tour and My Shows headers** — Each is composed for what it is. Venues have Copy address beside Open in Maps; artist and venue menus read Share, Edit, then Delete; the member page has a small edit pencil. Figures sit in aligned columns and stack on phones. My Shows links quietly to your community profile. The Shows tab uses a ticket icon.
- **Recap** — Highlights read as a short report. The hero says "Including N festival days" under the Shows count. The story slides fit short screens and scroll when taller.
- **Onboarding** — Flat rows with a bold lead and one small static picture per step; the keyboard-shortcut mention is removed.
- **Merch** — The summary figures use the shared figure group.
- **Offline page** — A one-line status with the last update, and your saved shows as a compact dated agenda with saved posters. Open full app, every offline state, warning and recovery action, and the read-only behaviour are unchanged.
- **Loading and empty states** — My Shows, Merch, Badges, Recap and Shows hold the shape of the page while they load. A profile error says which page it stopped.

### Fixed
- **The show page scrolled sideways at 320 px** — The ticket line in Your plan now wraps (SH-05).

### Deferred
- Notification Center overhaul (swipe actions); private production-data test environment; the Went button; one consolidated streaming-profiles entry; the Administration pages in the Settings design language; changing the account email address.

### Technical
- No migration. Concert Day, Festival Mode and Live Mode are intentionally unchanged.

---

## [2.1.5] - 2026-12-20

A performance release: fewer requests, less script and steadier pages. No migration, no new feature and no change to what anyone can see or do.

### Changed
- **Fewer requests on the main pages** — The Companion hub arrives with its list instead of asking for it (its first paint is about 240 ms sooner on a throttled phone connection); My Shows reads its list and its spending summary, festival-wide expenses included, in one request instead of two; Music reads the artist list only when the Artists tab is opened; Merch reads its item data together instead of one part after another; the festival and show Companion reads run their independent parts together; Settings pages that need nothing from the profile no longer wait for it.
- **Lighter long lists** — Shows, Home, the calendar, groups, costs and artist lists no longer prefetch every link in view (Shows: 27 to 17 prefetch requests and 110 to 55 KB; Home: 25 to 18 and 83 to 55 KB). Upcoming shows draw 24 at a time with a "Show all" button.
- **Quieter notification checks** — The Notification Center checks every 60 seconds while the page is in use, every 120 seconds when it has been idle, and every 180 seconds after several empty checks. Coming back to the page, touching it or regaining the connection checks at once; push delivery is unchanged.
- **Quieter offline copy checks** — A timed check of an unchanged offline copy slows to every 30 and then every 60 minutes while no saved show is within 36 hours. A change, a saved answer, reconnecting or a manual refresh still checks at once.
- **The Recap Community tab loads its charts when first opened** — The Recap page no longer carries about 110 KB of compressed script for a tab that is not showing.
- **Recap no longer repeats a badge evaluation** that the badges read has just run for the same member.

### Fixed
- **Pages that jumped as they loaded** — My Shows (layout shift 0.52 to 0.07), Merch (0.27 to 0.01) and Settings Account (0.29 to 0) now hold their places: the loading screens fill the first screen, the Coming up figure and the Merch statistics keep their space, and the page footer is below the fold from the first paint.
- **The upcoming shows list never leaves a show out** — It is read in verified pages with an exact count and answers with an error, not a shorter list, if a page cannot be read.
- **Windows development loop** — Linting changed files is batched to fit a Windows command line.

### Technical
- No migration. Measured in the Demo build at 390 px width with a 4x CPU slowdown, median of five runs; the record is in the private project documents.

---

## [2.1.4] - 2026-12-20

### Added
- **Link an artist by hand, and unlink one** — An administrator can link an artist to Spotify or Apple Music by pasting an ID or a profile link, and sees the matched artist before confirming. Unlinking removes only the link: releases, tracks, artwork, lineups and attendance stay. Unlinking Spotify also stops release tracking for that artist, because tracking needs a Spotify profile.
- **Delete a show you added, for an hour** — The member who added a show can delete it within 60 minutes while nobody else has recorded anything on it. It moves to the recycling bin, where only an administrator can restore it. A show with no recorded creator stays administrator-only. (MIG-088)
- **Festival-wide expenses** — Record an expense for a whole festival (a wristband, camping) as well as for a single day. It is counted once in your total and by category, never added to one day, so the most and least expensive day stay day-level. (MIG-089)
- **Venue time zones** — An administrator can set a venue's time zone. Calendar files and the subscribed feed then carry the right zone for that venue, and a show's typed time is read in it. A venue without a zone behaves as before (Eastern). Statistics, Recap and reminders stay on Eastern time. (MIG-090)
- **Progress on each badge** — Cards and details show "x of y" with a bar for the badges that can be measured, "this year" for yearly ones, and every tier threshold for track badges. Hidden badges show nothing.
- **Consecutive months with the same count** — Recap notices a run of months with an equal number of shows.
- **A placeholder for shows without a poster** — A vertical picture on one of eight named gradients (Midnight Violet, Ember, Deep Ocean, Forest Night, Rosewood, Dusk, Slate Teal, Plum Wine), the Tally mark, and the show's title and place. The same show always gets the same gradient. An official poster is never replaced.
- **Installed-app launch animation** — The installed app now fades in when opened from the home screen.
- **Unsaved Settings and profile edits are recovered** after you navigate away or reload, for your account only and only temporarily.

### Changed
- **The introduction is six steps** — Welcome and navigation; shows and attendance; Concert Day, Festival Mode and reminder timing; music and calendar; your collection with attendance-name and spending privacy; then install and notifications on the last step. Every preference is optional, shows your current value, and nothing is saved unless you change it. The last step always says whether installing or notifications are available on this device.
- The 2.1.3 entry for the morning-of-the-show reminder default now records that hosted development received MIG-084 on 2026-12-19 as well.

### Fixed
- The demo seed no longer depends on a show a few days after its reference day, which failed 32 tests once that day had passed.

### Technical
- Three migrations, required in this order before the application deploy: `20261228100000_creator_show_self_delete.sql` (MIG-088), `20261228110000_festival_expenses.sql` (MIG-089) and `20261228120000_venue_time_zones.sql` (MIG-090). All three are additive and were applied to hosted development and to V2 Production on 2026-12-20 (production after a verified backup, each with its precheck and readback), and are pinned in `tests/infrastructure/incremental-migrations.test.mjs`.

---

## [2.1.3] - 2026-12-19

### Added
- **Live Mode for Concert Day and Festival Mode** — A new I'm Here button ("Let your friends know you've arrived and switch to live view.") turns the page into a live view: the header contracts, the poster becomes a thumbnail, the button becomes a small green I'm Here pill, and the current set, the next set, the full schedule and then who's going come first. Ticket, checklist, directions and venue notes fold into sections below, and the compact header still opens to your ticket. Pressing the green pill again undoes it at once, with no confirmation. Live Mode is never started by the clock, and it is remembered on this device until the show is over. At a festival each day has its own check-in.
- **The installed app opens on the concert while a show is on** — Open Show Tracker from your home screen from the doors until an hour after the last set, while you're Going to that show, and it opens on the concert (or the festival, on a day you're Going to) instead of Home. It decides on each fresh launch, so the Home tab and coming back to the app leave you where you are. Two shows on at once open the Today page. Settings > Offline has a switch, "Open to the concert", on by default and kept on this device. Browser tabs are not affected.
- **One tab for the event you are at** — The bottom tab now says "Concert" or "Festival" for whichever event is on now, or starts next, instead of "Today". When a second event is open at the same time, a small "also on" link at the top of the page takes you to it. The installed app uses the same choice when it opens on your concert.
- **The festival timetable fits the screen it is on** — On a phone, time runs down the page with a column for each stage and the grid runs edge to edge; on a desktop it runs across with a row for each stage. Every column and set is as wide as its own names and times need, so no artist name or time is ever cut off, and a day that is wider than the screen scrolls sideways under a fixed hour column. A set with no end time now runs until the next set on its stage, on the live board as well as the grid (the last set of a stage with no end shows no countdown). Back-to-back sets are no longer pushed into side-by-side columns or extra rows. The Sat/Sun day switcher spans the whole header, with smaller labels on a festival with many days, and has no stray scrollbar on desktop. The festival's date range and name wrap on the narrowest phones instead of being cut. The raised tab in the bottom bar has a little more room above its label.
- **A quicker schedule editor** — Edit times is now a list of acts with a name and two times each, built for filling in a whole timetable at home. Add the acts in running order from the top: tap a lineup artist or type any name, and the next act can start where the last one ended. The day follows the time (12:30 AM is the next morning), the length is shown beside the times, and times are exact to the minute (1:45 to 2:31 works). A length over six hours or two overlapping sets on one stage gets a note. Type, stage and day are under More, and on a festival day the stage is on every row. Nothing about how times are saved has changed. On a festival day it can be filled in one stage at a time: pick a stage (or name a new one), and Add set puts the new act on it, so the Stage field and the suggested start follow that stage.
- **Friends see you've arrived** — A small green dot on your picture in Who's Going, for other members only. No location is used, nothing says who has not arrived, the order is unchanged, and the dot goes when you undo or when the show is over. Arriving does not change your RSVP, ticket, statistics, badges or Recap. Without a connection the live view still works on your device, and the app says friends can't see you've arrived; nothing is held back to send later.
- **Artist pictures in the live view** — The current set, the next set and the full schedule show artist pictures (Spotify or uploaded), overlapped for back-to-back sets, with a fallback when there is none. The time reads "64 min remaining · Ends 2:00 AM".
- **Clear states through the night** — Before the first set, on now, between sets, "On now · Final set", and "That's all for tonight. Get home safe." once everything has finished. A show with no set times never shows the goodbye. At a festival, one stage finishing does not end the day, and a stage or My plan filter falls back to the whole day with a note.
- **Back to Top** appears only after you have scrolled a real distance on a page that scrolls, sits above the mobile bar and the phone's safe area, and moves focus to the page's main content.
- **Copy actions with one confirmation** — Copy a venue's address, a show's lineup (headliners and support apart), a Concert Day or festival-day schedule, your own festival plan, and a presale code. Every copy in the app now says "<What> copied", or "Couldn't copy" with what to do instead.
- **Share artists and venues** — Both profiles have a Share item in their menu: your device's share sheet where there is one, otherwise the link is copied.
- **Show countdown labels** — Upcoming shows say Tonight, Today, Tomorrow or In N days next to the date; a show that starts after midnight counts with the night before.
- **Recently viewed in search** — Opening the search field shows the five shows, artists and venues you opened last. They stay on this device, are kept apart for each account, and can be cleared.
- **Fullscreen poster viewer** — The poster opens fullscreen with pinch, double-tap and wheel zoom, panning, keyboard zoom, Download, and swipe-down, tap-beside or Esc to close.
- **Audit log links** — An entry opens the show, group, artist or venue it changed, or says plainly that the record no longer exists.
- **Export one show as JSON** (administrators) — A show's menu has Export JSON, a file the Bulk Importer accepts: details, lineup, venue and a poster reference, with no member data.
- **Confetti** when a Concert Day or Festival Mode checklist becomes complete (not on reload, not with reduced motion).
- **About this app** in Settings — version, whether it is running as the installed app, the last offline save, Check for updates, and Copy diagnostics (no names, emails, addresses or tokens).

### Fixed
- **Show reminders default to the morning of the show for everyone who never chose a timing** (applied to V2 Production on 2026-12-19 by the owner, checked and read back; the repair found no row to change there) — Production sent a reminder at 6:00 PM the evening before a show to a member who had never picked a timing. The database default was still the evening before, and any save of another notification setting stored it, which then overrode the 9:00 AM default of 2.1.1. MIG-084 (`20261225110000_reminder_timing_default.sql`) sets the database default to the morning of the show and, once, moves rows still on the evening before that were last saved before the new default existed (2026-12-18 13:34 Eastern). A timing chosen after that is kept; a member who chose the evening before earlier picks it again in Settings > Notifications. Reminders already created keep their time. It was applied with `apply-hosted-incremental.sh` and the precheck and readback `mig-091-*.sql`; this change brings the file into `main`. It was applied to hosted development on 2026-12-19 as well (that database had no members, so the repair changed nothing there).

### Changed
- **Schedule comes before Who's going / Who went on phones**, in and out of Live Mode.
- **The "Thanks for coming / It counts in your history" block is gone**; the Went control is a small button.
- **After midnight an ongoing show says Tonight or Today, not Yesterday.** Stored dates and history are unchanged.
- **The bottom bar glides between tabs on a phone** — A single marker now slides along the top of the bar to the tab you pick, straight across the tabs in between (Home to Profile), the icon pops slightly, and the page content slides in from the side the new tab sits on. It plays only when the tab changes (not inside a tab), only below the bar's breakpoint, and not at all with reduced motion; the Event Companion's raised circle keeps its own animation. Demo Mode: unchanged behaviour, fully available (client-side only).
- **Recap, My Shows and the Shows list are much faster** — Each row a page read paid a separate recycling-bin check in the database; it is now checked once per request. Measured on a test copy with about 260 shows: Recap 25.9 s to 0.7 s, My Shows 7.6 s to 0.5 s, the Shows list 3.0 s to 0.9 s. Nothing anyone can see changes.
- **Fewer requests on every page** — Show, artist, venue, group and festival pages no longer ask the server separately whether you are an administrator or which appearance you saved; a page address resolves in one read; Music loads its releases in at most two requests instead of seven; the Achievements page reads your records once instead of twice; Recap reads its list of years in one small request.

### Fixed
- **The Schedule's time line no longer sits at the top before the show.** It appears when the show starts, follows the real time, and disappears after the last set, including past midnight.
- **Show reminders default to the morning of the show for everyone who never chose a timing** (applied to V2 Production on 2026-12-19 by the owner, checked and read back; the repair found no row to change there) — Production sent a reminder at 6:00 PM the evening before a show to a member who had never picked a timing. The database default was still the evening before, and any save of another notification setting stored it, which then overrode the 9:00 AM default of 2.1.1. MIG-084 (`20261225110000_reminder_timing_default.sql`) sets the database default to the morning of the show and, once, moves rows still on the evening before that were last saved before the new default existed (2026-12-18 13:34 Eastern). A timing chosen after that is kept; a member who chose the evening before earlier picks it again in Settings > Notifications. Reminders already created keep their time. It was applied with `apply-hosted-incremental.sh` and the precheck and readback `mig-091-*.sql`; this change brings the file into `main`. It was applied to hosted development on 2026-12-19 as well (that database had no members, so the repair changed nothing there).

### Technical
- One migration, `20261227100000_companion_arrivals.sql` (MIG-087, applied to hosted development on 2026-12-19; apply it to production, after a verified backup, before the application deploy): table `companion_arrivals` with member-only reads, own-row insert and delete limited to the day before to three days after the show, the recycling-bin guard and trigger. Not part of any statistics or Recap read. New route `PUT /api/shows/[id]/arrival`.
- Two migrations, required in this order before the application deploy: `20261226100000_recycled_show_check_once_per_query.sql` (the thirteen `*_hide_recycled_show` policies read the recycled-show ids once per statement through `private.recycled_show_ids()`; same visibility for every caller) and `20261226110000_recap_started_show_years.sql` (`public.started_show_years(timestamptz)`, security invoker, which the new Recap code calls). Applied to production on 2026-12-19 (already live since the performance release).

---

## [2.1.2] - 2026-12-18

### Added
- **Show Tracker works without a connection** — While you're online, the app saves the shows you answered (Going, Maybe or Not going) for the next 30 days on your device, automatically: dates, times, venue and address, lineup, set times, your ticket status, your checklist, and for festivals every day, every stage, the whole timetable and your plan. With no signal (airplane mode, a crowded venue, a field with no coverage) open Show Tracker as usual, even after closing it completely, and those shows are there: Concert Day and Festival Mode with what's on now and next, switching days, filtering stages, your plan and its clashes. A page that takes more than four seconds to arrive shows the saved copy instead of a spinner.
- **Offline is read-only** — Without a connection nothing can be changed: RSVPs, tickets, plans, checklists, set times and every other change need a connection, and nothing is held back to send later. The app says so, and shows when the saved information was last updated.
- **Settings > Offline** — Shows what this device has saved and when it was last updated, with Update now, Remove from this device, and a switch to stop saving on this device.
- **Offline notice** — When the connection drops, a short notice says you're offline and links to your saved shows; when it comes back, the app says so and updates.

### Fixed
- **Apple Music links now say whether anything is searching for them** — Automatic Apple Music matching needs two things: the switch in Release Management and a scheduler that calls the server every few minutes. The administration pages used to read "on" as "working" even when nothing was calling, so new releases stayed unlinked until an administrator pressed Run a batch now. Integrations & Jobs, the Overview and Release Management now show whether the scheduler is calling and when it last did, and warn when the switch and the scheduler disagree.

### Technical
- The service worker (`public/sw.js`) stores one static, member-free offline page (`/offline`) with exactly the scripts and styles it needs, per version, and answers a page request that fails or takes longer than 4 seconds (1.5 seconds right after a failure) with it; it still never stores a member's page, an RSC payload, an API answer or anything from `/auth`. Navigation preload is switched off (Firefox fails a dropped page request with it on).
- The member's copy is kept in IndexedDB (`show-tracker-offline`), read from `GET /api/offline/snapshot` (`private, no-store`, an ETag, 304 when unchanged) through an explicit allowlist: no email address, token, ticket barcode, payment or financial detail, photo or music link. One member's copy at a time, labelled with its database; signing out, another account signing in, a session the server rejects, or 30 days without an update removes it. Refreshes run at most every 15 minutes while the app is open (one at a time across tabs), at once after reconnecting, and keep the previous copy if they fail. Show posters for saved shows are kept in a separate cache (at most 60).
- One additive migration (`20261225100000_apple_music_scheduler_heartbeat.sql`): the Apple Music matching settings row records the time of every scheduled call, and the administrator status returns it with the newest scheduled run. No table, policy or privilege change; matching rules, retry policy and member pages are unchanged. The pages behave as before on a database without it. Demo Mode: unchanged; the demo runs on its own address and its data is fictional.

---

## [2.1.1] - 2026-12-18

### Changed
- **Notification Center redesign** — The page is now a day-by-day timeline: Today, Yesterday, then dated headings, each day one card of rows. The whole row opens what the notification is about, each row has a category icon, and an unread notification shows a dot, a heavier title and a tinted row (and is announced as "Unread"). Mark read, Mark unread, Dismiss and Restore stay visible on every row. The category dropdown became scrolling filter chips, the header shows how many are unread, a category with nothing in it has its own empty state, and the page sits in a narrower centred column on desktop. The page counts what is unread from its own response, so the "Mark all read" button no longer depends on the shared poller.
- **Show reminders default to the morning of the show** — A member who has not chosen a reminder timing is now reminded at 9:00 AM on the day of the show (or two hours before an earlier start) instead of 6:00 PM the evening before. Members who saved a timing keep it. A reminder that already exists keeps the timing it was created with.
- **Music page redesign** — Releases are cover tiles at every width (two across on a phone) with the Spotify and Apple Music links on the cover's corner; week headings drop their rule and show a count; tracked artists are cards; the toolbar reads "Last 90 days".
- **Artist page releases** — Release cards use the same cover treatment with larger artwork, and the section says how many releases are tracked.
- **Badges page redesign** — The Badges page now opens with one tinted masthead showing your latest badge and four measures, a Next up strip of the badges you are closest to earning, counts beside the Earned and Locked filters and each category, and earned and locked badges drawn differently in the grid.
- **My Shows has a masthead** — The top of My Shows is now the same masthead as the community pages: tinted by your photo, with the year you are looking at and a Community profile button inside it, and the year's attended shows, artists and venues (plus the shows you are going to) along its foot. Upcoming shows you are going to show a countdown beside the title. An All time chip (first, with the latest year still opening) lists every show you have recorded, with the year in each month heading. Nothing about your spending or privacy changed.

### Technical
- `lib/notifications/groups.ts` groups notifications by Eastern-time day (new tests in `tests/notifications/day-groups.test.mjs`); the reminder default is `DEFAULT_SETTINGS.reminderLead` in `lib/notifications/preferences.ts` (no migration: every save writes the timing, and members with no saved row take the code default).
- No schema or migration changes. `/api/costs/shows` accepts `year=all` and reads RSVPs in pages (a full history no longer stops at 1,000 rows); attendees under "Who went" are listed in the order they answered. Everything else is presentation, plus the reminder default. Demo Mode: notifications have no history there; the other pages behave as before.

---

## [2.1.0] - 2026-12-18

### Added
- **Warning about similar shows** — Adding a show now tells you when a show with the same artist, venue and day already exists, and never blocks you from saving.
- **Filter upcoming shows by your ticket** — On the Shows page you can show only upcoming shows where your ticket is secured, not yet secured, or has no status.
- **Names on show images** — Show images can list who is going, by first name. It is off by default; Settings > Privacy lets you opt out of names on shared images and in Discord reminders. The choice is kept when two accounts are merged.
- **Copy info from the share window** — The share window can copy the show's info as text, the same text as Copy info in the show's menu.
- **Presales on the show page** — Presale times and links for a show appear on its page, and the group is reminded in Discord shortly before each presale starts. Members do not subscribe individually.
- **Your RSVPs on the calendar** — Each calendar day marks the shows you are Going to or Maybe attending.
- **One festival lineup** — A multi-day festival page shows one lineup for all days, with the days each act plays.
- **Sort merchandise** — Sort by newest, oldest, artist or price; price sorting is available while prices are shown, and the choice is remembered on that device.
- **Integrations & Jobs by area, with Discord administration** — Administrators set the Discord server and where each kind of announcement goes, see the delivery history and when each bot last asked for work, and every change is recorded in the Audit Log.
- **Announcements from the database** — Show, release and presale announcements are queued and delivered through the database for the Discord bots.
- **Guests** — A member who is Going can say how many guests they are bringing, from one to five. After you choose Going (and answer the ticket question), a short "Bringing any guests?" question offers Yes, No or Dismiss; Yes opens a counter that saves when you press the checkmark. You can change or remove the count from the show page until a day after the show starts. Guests are only a number beside your name: they are not attendance and never count in statistics, badges, leaderboards, Recap or Discord, and clearing Going clears the count. When two accounts are merged, one count per show is kept. Needs `20261219130000_show_guest_attendance.sql` and `20261219140000_consolidation_guests_and_checklist.sql`.
- **Week view on the calendar** — The Shows calendar can show one week at a time, beside the month, with the same shows and RSVP marks.
- **SoundCloud links for artists** — Administrators can add a link to an artist's SoundCloud profile (a link only, nothing is fetched from SoundCloud); it appears on the artist page after Spotify and Apple Music. Needs `20261219100000_artist_soundcloud_links.sql`.
- **Event Companion** — On the day of a show you are Going to, a tab appears in the navigation (Concert for one show, Festival for a festival, Today when several are on), from the morning of the show until it is over. The page for a show (`/shows/<id>/day`) has your plan, the schedule with what is on now and next, how to get there, what to know before you go, who is going, and a private checklist: your ticket (kept in step with your ticket status), three built-in reminders (transport, venue rules, essentials) and up to 20 of your own per show. A festival page (`/series/<id>/festival`) adds a day switcher, a stage filter and a plan of the sets you want to see, with a warning when two overlap. Your plan is private, never counts as attendance and never changes your RSVP. Needs `20261217190000_event_companion.sql` and `20261217200000_consolidation_event_companion.sql`.
- **Replay the welcome tour** — Settings > Account can show the introduction again at any time.
- **Finish your profile** — A calm, optional card on Home lists a missing profile photo or bio and can be closed for good. Needs `20261219110000_account_checklist_dismissal.sql`.
- **Shows you attended together** — Another member's profile says how many shows you both attended.
- **Choose posters for Recap artwork** — The Poster Wall can leave posters out or put them first, and an optional switch (off by default) prints your own place in the community ranking on the artwork. Nothing is saved, and no other member's rank is ever shown.
- **Pronouns** — An optional Pronouns field, in your own words (up to 50 characters, nothing to choose from), appears when you set up your profile and in Settings > Account > Edit profile. It shows beside your username on your community profile, to people who can view your profile, and nowhere else; leave it empty to show nothing. Merging two accounts keeps the kept account's pronouns, or takes the other account's when the kept account has none. Needs `20261223100000_profile_pronouns.sql`.
- **Member photos in the administrator directory** — Registration and Members shows each member's profile photo. Needs `20261219120000_admin_member_avatars.sql`.
- **Calendar subscription** — Settings > Calendar can turn on a private link that Apple Calendar, Google Calendar or Outlook subscribe to, so the shows you are Going to appear in your own calendar. Shows you change your answer on, edit or delete follow on the calendar app's own refresh schedule (Google and Microsoft often take hours). The link is shown once and can be replaced or turned off at any time; it carries only show titles, venues, cities and times. It stays off until the owner deploys the calendar gateway and activates it. Needs `20261219150000_calendar_feed.sql`.
- **Notification Center** — A new page lists what Show Tracker told you: a show you are going to changed its time or place, a reminder for a show you are going to, and badges you earned. You can mark each one read, dismiss it, or mark all read; each links to the show; the account menu shows how many are unread. Settings > Notifications chooses, per kind, whether it appears in the Center and whether it is pushed to your devices, sets quiet hours (pushes wait, the Center never does) and when show reminders arrive, and can hide show details on the lock screen. Push is opt-in per device (on an iPhone it needs the web app added to the Home Screen) and removing a device or signing out stops it. Nothing is sent anywhere yet: the scheduler and the push keys are not set up, so only the Center works and the badge entries appear. Needs `20261220100000_notification_engine.sql`.
- **Back-to-back sets, repeat sets and labelled sets** — A show's lineup can mark two or more artists as one back-to-back set, list the same artist twice, and label a set (for example Detox). A show is still one show: the extra sets only add to sets seen, which now appears next to shows and artists on Home, My Shows, profiles, artist pages and Recap. A back-to-back set counts once as a set and once for each artist. Nothing is guessed for older shows. Needs `20261221100000_performances_and_attendance_review.sql`.
- **Which sets did you see?** — After a show you were going to, an optional card on Home lets you say which sets you actually saw, or say you were not there (which removes your Going answer and tells you so). Not now and closing change nothing, and badges you already earned are kept. Show Tracker can also tell you once, in the app and only at 10:00 the morning after, when the notification scheduler is on; it is off for now.
- **Recycling bin for shows** — Deleting a show now moves it to a recycling bin instead of destroying it. Administrators open it from Show Management (Recycling bin), restore a show with everything it held, or delete it for good by typing DELETE; each is recorded in the Audit Log. A show in the bin is gone for members everywhere (lists, search, calendar, statistics, Recap, notifications). Needs `20261222100000_show_recycling_bin.sql`.
- **Delete several shows at once** — Administrators can select up to 100 shows in Show Management and move them to the recycling bin in one step, with a summary of what they hold first. It is all or nothing.
- **Merge duplicate artists** — Administrators can merge one artist into another from Artist Management: a preview shows every lineup, release, follow and merchandise link that moves, differing Spotify, Apple Music or SoundCloud links need an explicit choice, and a merge is blocked when both artists play the same show or a secret achievement depends on one of them. Nothing is merged automatically. Needs `20261222110000_admin_artist_merge.sql`.
- **Data checks you can click** — The counts in Data Management open the matching list in Shows, Venues or Artists with the filter already applied.
- **Link or change an artist's Spotify profile** — Any member can see which Spotify profile an artist is linked to, and link an artist or replace its profile from Edit artist by searching Spotify. A profile that already belongs to another artist can't be chosen, and every change is recorded in the Audit Log under the member's name. Members can't clear a link or create an artist with one. Needs `20261224100000_member_artist_spotify_link.sql`.
- **Hide people from the Audit Log** — The Audit Log can hide changes made by chosen people (administrators only; the log itself is never changed). Needs `20261222120000_audit_actor_exclusion.sql`.
- **Anyone can write a show's set times** — Any member can add, change and delete the times on Concert Day or Festival Mode, and the page says who last edited them and when ("a former member" if they have left). "Know before you go" is still written by administrators. Every save is one entry in the Audit Log, listed under Shows. Needs `20261224110000_member_timetable_editing.sql`.
- **A page of its own for a show** — A show's page is now a page, not a list card: the poster and title lead, with the date, place and who is going beside them, the lineup next to your plan (RSVP, ticket, guests) and the people going, and the entry to Concert Day or Festival Mode sits on the foot of the top section instead of floating beside it.

### Changed
- **Welcome tour** — The tour is now seven steps and points to what is new: attendance with guests and sets, the show-day tab, the Notification Center, members and calendar views, your collection with Recap, and Settings (where it says that your display name and username are required and everything else is optional). It makes no promise about notifications beyond the Notification Center's badge history, and members who already saw it are not shown it again; Settings > Account can replay it.
- **Pronouns are marked optional on setup** — The Pronouns field says it is optional and who can see it, and the Settings > Account summary names pronouns and the welcome tour.
- **Deleting a show** — A deleted show can be restored by an administrator; only the administrator's explicit "Delete permanently" removes it.
- **Tracking an artist no longer follows it on Discord** — Artists are tracked only in Show Tracker; releases of every tracked artist are announced.
- **Show image and Copy info** — The share window shows what the image will say about who is going, and its copy button is now "Copy info": the same text, in the same order, as Copy info in the show's menu (details, lineup, notes, tickets and the Show Tracker link).
- **Plain notification wording** — Settings and the Notification Center say "Coming soon" and "Push notifications are currently unavailable" instead of technical wording.
- **Guests after the checkmark** — A saved guest count reads "Bringing guests · N guests" with an Edit button; the plus and minus open only on Edit.
- **Presale when you add or edit a show** — Add show and Edit show have a collapsed Presale section before Poster and notes, and the show page's Presales box opens and closes (closed by default).
- **Lineup editing** — The lineup row menu says Change linked artist, Unlink artist and Set details; the set label is plain text; the same artist can be added again for a second set; a back-to-back label shows beside its own artist.
- **Recap Sets** — The Recap hero has a Sets figure (with festival days) and the sets line counts sets only; the story's top artists page reads "N sets from N artists" and the wrap-up card has a Sets figure; the Poster Wall can show every poster you kept.
- **Account menu and attendance** — Your name in the account menu opens your community profile, and choosing your sets on a show page also settles the Home "Which sets did you see?" card for that show.
- **Event Companion redesign** — Concert Day and Festival Mode take their colour from the show's poster (the app's own accent when the poster has no usable colour), with your ticket as a strip, who is going under the top, a concert schedule drawn to length with a line for now, and a festival schedule by stage with a My day view. The entry in the bottom bar is the third tab, a raised circle in the show's colour while you are on that page.
- **Artist, venue and member pages** — They share one top section: a larger picture tinted from its own colours, a bigger name, and the figures in a band along its foot. On another member's profile, "Shows together" is one of those figures.
- **Attendance counts read count first** — Past and upcoming show lines say "5 Went", "4 Going" and "1 Maybe".
- **Calendar page** — A new top section, a grid that lifts the days with shows, and an agenda with posters and a Next up marker. A Subscribe button on the page turns on, copies, replaces or turns off the calendar link, without going to Settings.
- **Settings** — Member and administrator settings share one look, with panels that open and close.
- **Show and festival links on Concert Day** — "Show details" and "Festival details" are buttons, not underlined links.
- **Pronouns example** — The Pronouns field's example now reads "e.g. he/him, she/her, they/them".

### Security
- **Invitation token removed from sign-in records** — The invitation token is no longer kept in a member's Auth identity record, for new sign-ups and for existing accounts.

---

## [2.0.5] - 2026-12-16

Historical records follow a member whether or not registration is open, two accounts belonging to one person can be consolidated by the database operator, and several security, performance and interface problems found in testing are fixed. This release needs four database migrations, applied before the deploy (see Upgrade notes).

### Added
- **Historical records without using up an invitation** — In Open registration, records an administrator approved for an invitation now reach the account created with that invitation's link, or one that signs in only with Google or Discord at the invited address, also when the address is confirmed some time after signing up. Administrators can preview, add and release a member's historical records from Settings → Registration → Members → Historical records, and each change appears in the Audit log. Needs database migrations `20261216180000_historical_association.sql` and `20261216230000_identity_safeguards.sql`.
- **Consolidating two accounts** — A database function moves the app data of one person's duplicate account into the account they keep, after a preview that shows counts only. The database operator runs it: there is no screen for it and no automatic undo, the duplicate account is not deleted, and members cannot link accounts themselves. Needs `20261216200000_account_consolidation.sql`.

### Changed
- **Lighter, quicker pages** — Everyday pages download about 35 KB less code, and the Music page loads a long release list several pages at a time instead of one after another.

### Fixed
- **Email links survive mail scanners** — Opening a confirmation, password reset or email change link now shows a page with a button, and nothing happens until you press it, so a scanner or link preview no longer uses up the link.
- **My Shows shows the venue's date and time** — A show's date and start time no longer change with the time zone of your phone or computer.
- **Accented city names** — A show's city can now contain accented letters, such as Montréal or São Paulo.
- **Back returns you to your place** — Home and the calendar keep their scroll position, and artist, venue, group and Music pages also keep opened rows, the selected tab and searches.
- **Festivals are described by day** — A festival now says which days you are going to or attended, and its ticket figure shows the days a ticket covers. Ticket records and attendance counts are unchanged.
- **Small screens** — Long words and narrow spending rows stay inside the screen, and the generated share image is shown whole in the preview.
- **Ticket buttons open the app on a phone** — On a phone or tablet, the button for a secured ticket opens the Ticketmaster or DICE app instead of a web page where the provider's app can take the link (Ticketmaster from its home address with the app-launch parameter, DICE from its link address). Computers keep the account pages. Eventbrite already opened its app; AXS, TicketWeb and Universe stay websites. Tested on one iPhone with the apps installed; see Known limitations.
- **Easier tapping** — Row menus, tabs and segmented controls have full-size touch targets, and Delete is set apart from the other show actions.
- **Posters on past shows** — A past show's poster can now be added or replaced from Edit Show.
- **Screen readers** — Show cards are named by their show, and pickers announce their current value.
- **Release refresh** — Each artist is read from Spotify at most once every 10 minutes, and two refreshes at the same moment no longer read the same artists twice. Pressing Refresh again sooner says when to try again. A refresh stops early when Spotify is limiting requests or keeps failing, and it now reaches every tracked artist when there are more than 1,000.

### Security
- **RSVPs are saved only through the app's RSVP function** — A direct write to the database could skip the past-show rule and leave ticket details out of step. Needs database migration `20261216100000_rsvp_writes_through_function.sql`.
- **Holding an address is no longer enough to receive its history** — Registering someone else's invited address and waiting for them to press Confirm, or moving an account to an invited address, attaches nothing. Needs `20261216230000_identity_safeguards.sql`.
- **Removed, frozen and consolidated accounts** — Removing a member revokes the unused invitations for their address. A frozen account, and the duplicate left after a consolidation, lose access to app data at once instead of when their sign-in token expires.
- **Frozen or consolidated accounts are refused by privileged routes too** — The routes that act with the app's own elevated access (refreshing and linking artists, stopping tracking, deleting a show, recording achievements after an RSVP or recap, saving attendance, and every administrator route) now confirm that the signed-in account is still an active member. A consolidated duplicate that is unfrozen by mistake can sign in but is answered as signed out, instead of being accepted by a route that checked only the sign-in.

### Removed
- **Scheduled Spotify release check** — `GET /api/cron/check-releases` and the `Check Release Radar` workflow are gone. Refreshing releases from the app is unchanged. If you self-host and relied on a scheduler calling that address, it now returns 404: stop the schedule.

### Technical
- A new database migration refuses to apply if it would store a function with Windows line endings (`supabase/migration-guard.sql`).
- Local development can test photo uploads without the hosted file store: `node scripts/blob-standin.mjs -- npm run dev`.
- Vercel builds automatically only for `main`, `demo-release` and `preview/**` branches (`vercel.json`).
- Server code creates its service-role Supabase clients when they are needed instead of keeping one for the life of the process, and every actions file and request-schema module is classed high risk for test selection.
- The package and lockfile version is 2.0.5; the demo's sign-in page shows it.

### Upgrade notes
- Apply `20261216100000`, `20261216180000`, `20261216200000` and `20261216230000`, in that order and in one sitting, before deploying, then deploy without delay. Do not stop after `20261216180000`: until `20261216230000` is applied, a confirmed address is enough to receive approved history. No new environment variable or configuration is needed, and the email templates do not change.
- The previous build keeps working on the migrated database, both before the deploy and after a rollback, with one exception: its Audit log page fails to open once the log holds a historical records or account consolidation entry. No record is lost. Rolling back to the previous build with this release's `lib/audit.ts` and `components/audit/AuditEntry.tsx` avoids it. A rollback needs no database change.
- The new rules for historical records apply as soon as the migrations are applied, before the new build is deployed. Until the new build is live, an Open-registration sign-up through an invitation link does not receive history automatically.

### Known limitations and checks still owed
Shipped as described above. Not shipped, and not yet verified:
- **Not shipped:** a screen for consolidating accounts (the database operator runs it; no automatic undo); opening a ticket in the external browser; opening the AXS, TicketWeb or Universe apps; any V2.1 feature.
- **Tested locally only, with synthetic data:** historical records, account consolidation (including a frozen account and a recent session being refused), the RSVP function, email links, uploads through a local stand-in for the file store. They have not run against the hosted database or the real file store.
- **Checks deferred until this release is deployed from `main`:** production performance and navigation responsiveness, Music release-list performance and the refresh cooldown, the Prism animation's performance, and Firefox and Safari compatibility.
- **Device checks owed:** Android and iPad, and the behaviour of the ticket buttons when the provider's app is not installed (a DICE link then goes to the App Store page on an iPhone), have not been tried on a device; the iPhone VoiceOver check has not been done.
- **Known residual risks:** a consolidated duplicate that is later unfrozen can still sign in, though it can read and change nothing (the database and every privileged route refuse it), so duplicates are still kept frozen; the consolidation archive has no retention period yet (to be set before the first production consolidation); a sign-up's invitation token stays in the account's identity record (older than this release, low risk; planned early in V2.1).

---

## [2.0.4] - 2026-12-13

Members can install Show Tracker on their phone or computer, and links to the public demo show their preview image again.

### Added
- **Install Show Tracker** — Members are invited to add Show Tracker to their Home Screen, dock or desktop. New members see it as the last, optional step of the welcome introduction; members who already finished it see a card on Home once. Where the browser has its own install dialog (Chrome, Edge, Samsung Internet) the button opens it; on iPhone and iPad it shows the Add to Home Screen steps. **Not now**, or leaving it unanswered, waits 90 days and asks again on a later visit; **Don't ask again** stops it in that browser, and so does installing. It never appears in the installed app, in browsers that cannot install, or in the public demo. Settings → Account → App offers installing at any time, with steps for Safari on a Mac and Firefox for Android too. The answers are kept in that browser only.

### Fixed
- **Public demo link previews** — Links to the public demo now show their preview image: the image and address point at the demo's public domain instead of a protected Vercel address. Production previews are unchanged.

### Technical
- The choice is kept in the browser's local storage under `show-tracker.install-invitation`; no database or account change. An invitation is recorded only once it is actually on screen, and installation only when the browser confirms it (`appinstalled`).
- `public/install-capture.js`, loaded from the page head, keeps Chromium's install prompt if it arrives before the app's own scripts. Install dialogs, installed-app mode and Add to Home Screen were tested with mocked browser APIs, not on physical devices.

---

## [2.0.3] - 2026-12-13

A branding release: Show Tracker gets its own logo, Tally, across the app, its icons, link previews, emails and shareable images.

### Changed
- **New logo: Tally** — Four leaning coloured strokes crossed by a fifth. It appears beside the name in the header, on the sign-in, invitation and legal pages, in the browser tab, on the installed app's icon, in link previews and on Recap and show images. The name and the app's themes, navigation and other icons are unchanged.
- **Emails** — Invitation emails sent by the app show the logo in their header. The account emails sent by Supabase Auth (confirm your address, reset your password, change of email and the security notices) carry the same logo in `supabase/templates/`, and show it once those templates are installed on the hosted Auth service, which is done separately.
- **Installed app** — New icons for Android, iPhone, iPad and desktop installs. The previous icon addresses keep working and now serve the new artwork. Android draws its startup screen from the manifest, now on the dark `#0B0B26` background. For iPhone and iPad, the app declares startup screens with the logo, light and dark, in portrait and landscape, for current screen sizes; iOS decides when to use them, and they have not yet been checked on a physical device. iOS is reported to keep the icon and startup screen from when the app was added, so an existing install may need to be removed from the Home Screen and added again to show them.
- **README** — The logo heads the README, and its screenshots are retaken from this version with fictional data.

### Technical
- Brand files live under `public/assets/brand/v1/` and are generated by `node scripts/generate-brand-assets.mjs` from `lib/brand/tally.ts` (`--check` fails when they are out of date). The email logo's address, `/assets/brand/v1/email-logo-56.png`, is permanent: emails already sent point at it.
- The service worker precaches the new icons; startup images are not precached.
- **Version metadata** — `package.json` reads 2.0.3, and the demo's sign-in page shows it.

### Upgrade notes
- No database migration, environment variable or configuration change is needed. Deploy as usual; existing accounts, history, expenses and preferences are unchanged.
- To show the logo in Supabase Auth's own emails, install the templates in `supabase/templates/` on each hosted project (see its README). Until then those emails keep their current design.

---

## [2.0.2] - 2026-12-13

A maintenance release after launch: a public demo of version 2, corrections from the owner's review before member invitations, and show cards that give the date and time in the same place on every screen.

### Added
- **Public demo** — https://show-tracker.emontofazzal.com/ runs Show Tracker with fictional members, shows, artists, releases, merchandise and badges, without an account or sign-up. Visitors continue as a member or as an administrator. Their changes stay in their own browser for 24 hours, and Settings → Account → Reset demo starts again. The demo uploads nothing and makes no outside requests, so outside services such as Apple Music say they are not connected. It is this same application built in Demo Mode (`demo/README.md`); regular builds leave the demo's engine, data and artwork out.
- **Demo checks** — `npm run demo:check` builds the demo's data and runs the demo tests. `npm run demo:check -- --full` also builds the demo, checks it in a browser across two server processes, keeps each server's output and fails on the errors listed in `demo/server-output.mjs`. `node demo/smoke.mjs <demo address> --expect-commit <commit>` checks a deployed demo from fresh visits of its own without changing anyone else's: both roles, RSVPs including Not going, journals copied between visitors or edited, a replayed signed-out session, refused outside services, the deployed commit, and Reset. It refuses any site that is not the demo.

### Changed
- **Page addresses** — Your own pages move from `/my-profile` to `/profile` (My Shows, Merch, Badges, Recap, Settings and the administration pages under it), and other members' pages from `/members/…` to `/member/…`. Old links, bookmarks and installed shortcuts redirect to the new address with the same path and query. API addresses are unchanged.
- **Expense amounts** — Settings offers "Hidden by default" or "Always shown"; with "Always shown" there is no Reveal/Hide button, and pages without amounts show none. On My Shows the button sits inside the spending panel.
- **Profile photos** — Photos up to 20 MB can be chosen; you position, zoom and rotate them in a circle, and only a small resized image is uploaded.
- **Show image** — Downloading or sharing a show image first shows a preview of the exact image. Phones that can share images offer Share instead of Download, here and for Recap artwork.
- **Back** — Back on a show, artist, venue or member page returns to the page you came from and names it; Shows, My Shows and member pages keep their filters, tab and scroll position.
- **Tracked artists** — Stop tracking moves from a red button on every row to each row's menu.
- **Community profiles** — Shows on a member's page have small poster thumbnails.
- **Recap** — Tied busiest months are named as ties everywhere, and a venue without a picture gets its own street-plan artwork in the story.
- **Show dates** — Every show card reads the same way on phones and computers, whatever the poster's shape or with no poster: the title, then venue and city, then the date and start time together, then the countdown. The date and countdown are no longer printed over the poster.
- **Grouped shows** — Clicking anywhere on a tour, festival or other group's header (its artwork, name area, details or arrow) opens or closes its dates. The group name still opens the group's page and is underlined as a link.
- **README** — Describes the public demo and how to try it.

### Fixed
- **Badge evidence** — A yearly artist badge no longer counts the artist and its show as two records.
- **Public demo: Not going** — Choosing Not going for a show where you had a ticket status now sticks. Before, the next page threw away that visitor's demo changes and returned them to the starting data.
- **Public demo: Sign out** — Signing out no longer records a refused network request on the demo server; the demo still makes no outside requests.

### Technical
- The navigation's search box no longer loads the validation library and date formatting on every page.
- **Demo Mode in the build** — `@electric-sql/pglite` is now a runtime dependency, used only by demo builds; regular builds replace it with a stub. `npm run build` and `npm run dev` also run `demo/prepare.mjs`, which outside Demo Mode only removes demo artwork left behind by an earlier local demo build.
- **Version metadata** — `package.json` reads 2.0.2, and the demo's sign-in page shows it.

### Upgrade notes
- No database migration, environment variable or configuration change is needed. Deploy as usual; existing accounts, history, expenses and preferences are unchanged.
- Old `/my-profile` and `/members` addresses keep working through permanent redirects.
- The Demo Mode variables (`demo/README.md`) belong only on a separate demo deployment. The application refuses to start if they are incomplete or mixed with a real database's settings.

---

## [2.0.1] - 2026-12-13

A maintenance release after launch, for onboarding new members: invitations are emailed from the app, invitation links can be renewed, and every account email has a Show Tracker design.

### Added
- **Invitation emails** — Creating an invitation now emails it to the invited address from no-reply@edmadoptionclinic.org (the "Email the invitation" option is on by default and can be turned off). The page says whether the email service accepted the message, never that it was delivered, and the signup link can always be copied. The private note is never included in the email.
- **New invitation links** — A pending or expired invitation can get a new link, emailed or to copy, valid for 1, 3, 7, 14 or 30 days. The previous link stops working at once; the note and approved version 1 identities stay with the invitation. New links appear in the audit log.
- **Invitation validity** — Choose how long an invitation lasts, 1, 3, 7, 14 or 30 days (7 by default), when inviting someone or issuing a new link.
- **Email limits** — Invitation emails are limited per day (40 by default) with a one-minute wait between emails of the same invitation; the remaining allowance is shown on the Invitations tab.
- **Redesigned account emails** — Sign-up confirmation, password reset, email change, verification code and security notices share one Show Tracker design, kept in the repository with installation instructions.
- **Sign-in method notices** — Members are emailed when a Google or Discord sign-in is added to or removed from their account, alongside the existing notices for a changed password or email address.
- **Security policy** — `SECURITY.md` explains how to report a vulnerability privately.

### Changed
- **Privacy Policy** — Now says that Resend also delivers invitations and security notices, that open and click tracking is not used, and what an invitation email records and shows.
- **Legal links in Settings** — Signed-in members now find the Privacy Policy and Terms of Service in a "Legal" group at the bottom of Settings → Privacy instead of the application footer. Signed-out visitors still reach both pages from the sign-in screens.
- **README for version 2** — The README is rewritten for the current application: features by area with screenshots from made-up data, local development with a local Supabase stack, what a separate deployment needs (email settings and the source changes it currently requires), environment safeguards, privacy and security, and known limitations. Outdated version 1 walkthroughs, API examples and unverified performance figures are removed.
- **Continuous integration follows `main`** — The CI workflow now runs on pushes to `main` and on pull requests into it, since `main` became the production branch at the 2.0.0 launch.

### Technical
- **Database migration** — `supabase/migrations/20261213120000_invitation_email_delivery.sql` records when each invitation link was issued and each invitation email attempt (status only, no address or link), and adds the functions behind new links and email limits. It works with the 2.0.0 application, so apply it before deploying 2.0.1.
- **Version metadata** — `package.json` now carries the release version; it read `2.0.0-dev.1` at the `v2.0.0` tag.

### Upgrade notes
- Apply the database migration above before deploying.
- Invitation emails need a Resend sending key in `RESEND_API_KEY`; without it, invitations are created and their links copied by hand. Outside production, only addresses in `EMAIL_TEST_RECIPIENTS` are emailed. `INVITATION_EMAIL_DAILY_LIMIT` is optional (40 by default).
- Install the new Supabase email templates from `supabase/templates/` (subjects and steps in its README) and turn on the Identity linked and Identity unlinked notifications.

---

## [2.0.0] - 2026-12-13

Version 2 rebuilds Show Tracker from a single shared page into a multi-member app: everyone has their own account, every show, artist, venue and member has a page, and private details are protected by the database itself. The group's history from version 1 carries over. Full release notes: [Show Tracker 2.0.0](https://github.com/emonhoque/show-tracker/releases/tag/v2.0.0).

### Added
- **Accounts and invitations** — Individual sign-in with email and password, Google or Discord, replacing the shared group password. Registration can be invite-only, open or closed, and new members get a short guided introduction.
- **Show pages and calendar** — Every show has its own page with poster, full lineup, venue, links, RSVPs and tickets, alongside a month calendar view and the upcoming and past lists.
- **Ticket tracking** — Mark a ticket as secured, see which friends have theirs, and jump to the right ticketing site; where you keep a ticket stays private to you.
- **Artist and venue pages** — Each artist and venue has its own history with the group; artists without a Spotify profile are first-class artists.
- **Event groups** — Related shows, such as a tour run or a festival weekend, are grouped while each show still counts on its own.
- **Global search** — Shows, artists, venues, groups and members from anywhere in the app, accent-insensitive.
- **Personal home page** — Your next show with a countdown, your plans, recent numbers, new achievements and fresh releases.
- **Sets you saw** — For big lineups, mark which artists you actually caught; statistics follow.
- **Sharing and calendars** — Show images in portrait, square and story formats, and add-to-calendar (Google Calendar or `.ics`).
- **Administration** — Settings tools for shows, artists, venues (other names and merging duplicates), event groups, releases and achievements, plus a bulk show importer, member management, an audit log of administrative changes and data checks.
- **Themes** — Five colour themes (Monochrome, Blacklight, Lemonade, Crimson and Prism), each in light and dark, remembered with your account.
- **Privacy Policy and Terms of Service** — Public pages, readable without an account.

### Changed
- **Achievements** — Badges are redesigned as achievements with tiers, progress shown on locked ones, and secret achievements that reveal themselves when earned. Version 1 awards are recalculated from history under the new rules rather than copied.
- **Recap** — Any year or all time, with personal and group statistics, a full-screen story mode and shareable artwork.
- **Spending** — One editor per show with categories, yearly totals and per-artist figures; amounts are visible only to their owner and can stay hidden on screen until revealed.
- **New music** — Releases from tracked artists now include release types, collaborators, track lists and Apple Music links where available.
- **Merchandise** — The collection keeps photos, variants, condition, price and the show each item came from.
- **Interface** — Redesigned around phones and themes with accessible components, readable links for shows, artists and venues, and images reduced in the browser before upload (originals up to 10 MB, uploads at most 4 MB).

### Security
- **Row-level security** — The database decides who can read and change each row, so private details such as ticket location and spending are visible only to their owner; member pages require a session.
- **Project pinning** — A production deployment is pinned to one database project and refuses any other; previews and local runs accept only the development project.
- **Modern API keys** — Supabase publishable and secret keys replace the legacy anon and service-role keys, which the app now refuses.
- **Protected endpoints** — Scheduled and maintenance endpoints require a secret token.

### Technical
- **Platform** — Next.js 16 and React 19 with TypeScript, Tailwind CSS 4 and Supabase.
- **Database** — A fresh schema installed from three baseline migration files; version 1 databases are not upgraded in place (see `supabase/README.md`).
- **Testing and CI** — Unit, database, security, route and component tests on synthetic data, real sign-in tests on a throwaway local Supabase stack, and a read-only CI workflow with no secrets.

### Removed
- **Shared group password** — Replaced by individual accounts.
- **Discord RSVP sync** — Retired; RSVPs are made in the app.

### Known limitations
- **Discord notifications** — Release and presale notifications from the companion bot are paused and will return in a later release.
- **Scheduled release checks** — The endpoints exist but need an external scheduler with `CRON_SECRET`; no schedule is active yet.
- **Public demo** — The demo still runs version 1 with mock data until a version 2 demo is available.
- **Version metadata** — `package.json` at the `v2.0.0` tag still reads `2.0.0-dev.1`, and the README has not yet been rewritten for version 2.

---

## [1.10.3] - 2026-06-05

### Added
- **Show search bar** — Instant search below the filter bar on both Upcoming and Past tabs; matches against show title, artist names, city, and venue. Typing a partial term (e.g. "boston") surfaces all shows containing that string anywhere in those fields. Includes a clear (×) button.
- **Compact / expanded view toggle** — Button next to the search bar switches all show cards between the full expanded layout and a compact single-line layout. Preference is persisted in a cookie for future visits (expanded by default).
- **Compact card design** — Condensed card shows a 56×56 poster thumbnail, title, date/time, venue · city, and artist names on one row. Upcoming shows display inline Going / Maybe / Not Going RSVP buttons; past shows show an "I was there!" attendance toggle — no need to open the full card to RSVP.
- **Inline card expansion** — Clicking the poster or info text on a compact card expands it to the full card view inline; a "Collapse" bar at the top collapses it back. Switching the global toggle back to compact mode resets all inline expansions.

---

## [1.10.2] - 2026-04-09

### Fixed
- **Merch card text truncation** — Item names now wrap up to 2 lines instead of cutting off; show/venue text also wraps
- **Merch card emoji alignment** — Category and show emojis use fixed-width containers for consistent vertical alignment
- **Missing category colors** — Added distinct pill colors for jersey, sticker, flag, jacket, and accessory (previously fell through to invisible gray in dark mode)
- **iOS PWA menu button** — Switched to controlled dropdown state for reliable first-tap behavior on iOS

### Changed
- **Merch card layout polish** — Improved spacing, price prominence, and quantity/variant placement

---

## [1.10.1] - 2026-04-09

### Fixed
- **Mobile menu tap target** — Increased hamburger menu button size from 32×32px to 40×40px for easier tapping on mobile
- **iOS PWA first-tap delay** — Added `touch-manipulation` to the menu button to eliminate the 300ms double-tap-to-zoom delay on iOS PWA
- **Image modal swipe navigation** — Added touch swipe left/right to navigate between images on mobile

---

## [1.10.0] - 2026-04-08

### Added
- **Merch tracking system** — Full merchandise collection management integrated into My Profile
  - New `/my-profile/merch` page for browsing, adding, editing, and deleting merch items
  - `AddMerchModal` and `EditMerchModal` with Spotify artist search, show picker (auto-prefills purchase date), image upload via Vercel Blob, and quantity/price tracking
  - `MerchCard` with multi-image support (navigation and counter), signed/limited/custom badges, and price display
  - `MerchFilters` with dynamic category and artist dropdowns based on the user's collection
  - `MerchStatsBar` — compact chip-based stats overview (total items, total spent, top artist, top category)
  - `MerchCardSkeleton`, `MerchEmptyState`, `MerchErrorState` loading/empty/error states
  - `DeleteMerchDialog` confirmation dialog for safe deletion
  - `lib/merch.ts` — merch constants (categories, types) and helper utilities
  - `lib/validation.ts` — server-side validation for merch API inputs
  - `lib/types.ts` — `MerchItem`, `MerchCategory`, and related TypeScript interfaces
  - API routes: `POST/GET /api/merch`, `PATCH/DELETE /api/merch/[id]`, `GET /api/merch/stats`, `POST /api/upload-merch-image`
- **Merch badges** — 13 lifetime and 2 year-scoped merch badges
  - Lifetime: Souvenir, Collector (10), Hoarder (25), Walking Merch Booth (50), Autograph Hunter (signed), Pen Pal (5 signed), Rare Find (limited), Merch Sampler (5 artists), Brand Ambassador (10 artists), Big Spender ($500+), The Whale ($1,000+), A Bit of Everything (5 categories), DIY Fan (custom)
  - Year-scoped: Yearly Haul (5 items/year), Show Shopper (merch at 3 shows/year)
  - Secret merch badges — owning merch by a secret artist unlocks a companion `secret_merch_*` badge
- **Artist diversity badge tiers** — Added 250 ("Human Algorithm") and 500 ("Genre Doesn't Exist") unique artist lifetime badges
- **Early Bird badge** — Year-scoped badge for attending a show starting at 5 PM or earlier
- **Collapsible badge sections** — All badge category groups and secret badge sections are now expandable/collapsible with animated chevron indicators

### Changed
- **ProfileTabs component** — Added tab navigation bar across My Profile sub-pages (Shows, Merch, Badges, Recap) with active state highlighting
- **ImageModal multi-image support** — Now supports navigating through multiple images with left/right arrows and an image counter overlay
- **MerchStatsBar redesign** — Replaced the grid layout with a compact horizontal chip strip for a cleaner look
- **Shows tab icon** — Changed from dollar sign to ticket icon in ProfileTabs for consistency
- **Venue & artist badge criteria** — Updated descriptions and thresholds for clarity
- **Condition field removed from merch UI** — Simplified the merch form by removing the Condition dropdown (DB column retained for future use)
- **Show picker improvements** — Searchable dropdown with outside-click-to-close, auto-prefill of purchase date when a show is selected

---

## [1.9.0] - 2026-03-26

### Added
- **Badge system** - Full achievement/badge system for concert attendance
  - `lib/badges.ts` — single source of truth for all badge definitions, evaluation logic, and persistence
  - `GET /api/badges` — fetch and evaluate badges for a user; triggers unlock of any newly earned badges on every request
  - `POST /api/badges/backfill` — backfill badges for all existing users
  - `user_badges` table with `scope_year` column and unique index enforcing one unlock per (user, badge, scope)
  - Badges page at `/my-profile/badges` showing all badge categories with progress
  - Backfill script (`scripts/backfill-badges.mjs`) for retroactive evaluation
  - Badge unlock triggered automatically on RSVP save
- **Badge categories & criteria** - 5 categories with lifetime and year-scoped variants
  - **Attendance** — milestone badges (Debut, Getting Hooked, Double Digits, etc.) and yearly warrior
  - **Streaks & Timing** — back-to-back nights, triple threat, weekend warrior, monthly streak, night owl
  - **Venues & Cities** — venue explorer/collector, venue regular, city hopper, home turf
  - **Artists** — artist devotee/fan, diverse taste, headliner collector, local champion
  - **Social** — dynamic duo (co-attendance with the same person at 5+ shows)
- **Year-scoped badges** - Badges that can be earned once per calendar year (in addition to lifetime badges); `scope_year` persisted in DB
- **Secret artist badges** — hidden badges tied to specific Spotify artists that reveal only when unlocked
  - Included in the user badge response alongside standard badges
  - Artist badges section refactored into its own component with improved image handling
  - Supports both `lifetime` and `year` scope
  - Stored in a dedicated `secret_badge_definitions` table with RLS policies
- **Secret badge admin interface** - Full CRUD at `/my-profile/badges/admin`
  - Create new secret badge definitions tied to a Spotify artist ID
  - Edit existing definitions via `PATCH` endpoint
  - Delete definitions
  - Home button added to admin page header for quick navigation
- **Tab navigation on Badges page** - Separate tabs for Lifetime, per-year, and Secret badge categories with horizontal scroll hint animation on mobile
- **Recap page** (`/my-profile/recap`) - Concert summary page with personal statistics and leaderboard
- **PageHeader component** - Shared header layout used consistently across Badges, My Profile, and Recap pages; supports extra custom buttons
- **Home & back navigation buttons** - Home button on Badges, My Profile, and Recap pages; back button on Badges and Recap pages

### Changed
- **"My Shows" renamed to "My Profile"** - Button labels updated across all pages for consistency
- **Badge & Recap nav buttons use icons** - Replaced text labels with icons for improved visual clarity
- **Badge icon color coding** - Category badge icons now use distinct colors per category
- **Local year generation** - Year selection in My Shows and Recap pages is now computed client-side, removing an extra `/api/years` call
- **Recently unlocked badges** - Standard and secret badges merged into a single unified list, sorted session-new first then by date descending
- **Content Security Policy** - Updated to explicitly allow connections to Supabase and Google Fonts
- **Code cleanup** - Removed unused `addShowHref` prop from Badges and Recap pages

### Fixed
- **Secret badge total count** - Secret badges no longer inflate the total badge count; each unlocked secret badge adds exactly 1 to the denominator

---

## [1.8.2] - 2026-03-13

### Fixed
- **Spotify API February 2026 migration** - Updated all Spotify API calls to comply with the [February 2026 Web API changes](https://developer.spotify.com/documentation/web-api/references/changes/february-2026)
  - Removed `include_groups` parameter from artist albums endpoint; now filters by `album_type` client-side
  - Capped search limit to 10 (new Spotify max) with client-side clamping
  - Deprecated `getNewReleases()` — `GET /browse/new-releases` was removed by Spotify
  - Made `popularity` and `followers` optional in `SpotifyArtist` type (fields removed from API responses)
  - Updated `mapSpotifyArtistToArtist` to gracefully handle missing `popularity` and `followers` fields
  - Added detailed error logging with response body on all Spotify API failures

---

## [1.8.1] - 2026-02-19

### Fixed
- **Cost notes no longer truncated** - Notes on cost items now display on their own line with full text wrapping instead of being cut off
- **Cheapest Show stat** - Added Cheapest Show tile alongside Most Expensive Show and Cost per Artist Seen in the Spending Summary details section (3-column grid on desktop, stacked on mobile)
- **"Shows Attended" label** - Tile now reads "Total Shows" for the current/future year and "Shows Attended" for past years
- **Removed redundant \"Show details\" toggle** - Spending Summary details (Most Expensive, Cheapest Show, Cost per Artist, Spend by Category) now always visible when the summary is expanded
---

## [1.8.0] - 2026-02-18

### Added
- **My Shows page** (`/my-shows`) - Personal show dashboard with upcoming and past shows split into separate sections
  - Expandable show cards with poster, artists (headliners vs supports), attendees, and costs
  - Tap poster to open full-size image modal
  - Year selector to filter shows by year
  - View Recap button for quick access to recap stories
- **Cost Tracking** - Log and manage personal spending per show
  - Add costs by category (Ticket, Transport, Food/Drink, Merch, Accommodation, Other)
  - Edit and delete individual cost entries
  - Per-show cost total displayed on card
- **Spending Summary** - Collapsible yearly spending breakdown in My Shows
  - Total spend, average per show, most expensive show
  - Cost per artist seen and spend breakdown by category
- **My Shows nav button** - Added to main navigation and recap page header

### Changed
- Recap page moved to `/my-shows/recap` and nested under My Shows
- Recap button removed from main navigation; accessible via My Shows page
- Back navigation on Recap page routes to `/my-shows`

---

## [1.7.6] - 2026-02-09

### Fixed
- **City Validation** - Allow commas and periods in city field so values like "Boston, Massachusetts" are accepted

---

## [1.7.5] - 2026-02-09

### Added
- **Shareable Show Images** - Export show cards as styled PNG images for social media
  - Canvas 2D API renders show details including poster, artists with avatars, venue, date, and RSVPs
  - Server-side image proxy for CORS-free external image loading
  - Dark and light mode support matching the site's theme
  - Native share sheet on iOS/Android, direct download on desktop
  - Responsive button placement: after Calendar on mobile, after Copy Info on desktop

---

## [1.7.1] - 2025-12-18

### Added
- **Shareable Show Links** - Copy a direct link to any show that scrolls to it when opened
  - Link icon button visible in each show card header
  - Clicking a shared link auto-scrolls to the show with a highlight animation
  - Show links also included when copying show info

---

## [1.7.0] - 2025-12-18

### Added
- **Recap Stories** - Instagram-style story experience for year-end recaps
  - Tap-to-navigate story player with auto-advance (5 seconds per slide)
  - 9 beautifully designed slide types: Intro, Total Shows, Monthly Average, Busiest Month, Top Venue, Monthly Chart, Top Artists, Comparison, and Outro
  - 5 unique color themes that rotate through slides (Midnight, Neon, Sunset, Forest, Mono)
  - Dynamic personalized copy system with contextual messaging based on stats
  - Smooth mobile-optimized animations with reduced motion support
  - Progress bar showing slide advancement
  - Copy summary and share functionality
- **Comparison Slide** - See how you stack up against others in your group
  - Shows your rank among all attendees
  - Compares your show count to the group average
  - Personalized messaging based on your relative position

### Changed
- Redesigned "Your Year in Shows" chart with improved visuals
- Optimized all recap animations for smoother mobile performance
- Enhanced copy variety to avoid repetitive messaging across slides

### Fixed
- Names now properly capitalized in recap displays
- Chart elements no longer interactive (prevented accidental highlighting)

---

## [1.6.8] - 2025-10-31

### Fixed
- Login screen background now respects dark mode (replaced hardcoded `bg-gray-50` with theme `bg-background`).

---

## [1.6.7] - 2025-10-21

### Added
- **Days Until Show Display** - Show cards now display how many days until each show
  - Shows "Today" for same-day events
  - Shows "Tomorrow" for next-day events  
  - Shows "In X days" for future events
  - Shows "X days ago" for past events

### Changed
- Removed redundant "(Local)" text from date display

---

## [1.6.6] - 2025-10-10

### Changed
- Enhanced RecapChart user statistics display for better readability
  - Improved formatting of total shows and active months statistics
  - Better visual spacing and layout consistency
- Fixed ShowCard footer padding for improved visual spacing

---

## [1.6.5] - 2025-10-03

### Added
- **Toast Notification System** - Real-time user feedback for all actions
  - Toast notifications for adding/removing artists
  - Toast notifications for calendar exports
  - Toast notifications for show duplication
  - Toast notifications for release refreshes
  - Custom toast component with auto-dismiss functionality
- **Show Duplication Feature** - Quickly duplicate shows with one click
  - Duplicate show API endpoint (`/api/shows/[id]/duplicate`)
  - Discord notifications for duplicated shows
  - Preserves all show details except RSVPs

### Changed
- Refactored ArtistsListModal to use `useCallback` for better performance
- Updated service worker caches and versioning for deployment consistency
- Improved component performance and prevented unnecessary re-renders

### Fixed
- Cleaned up unused imports in duplicate route file
- Fixed ShowCardSkeleton component import consistency

---

## [1.6.4] - 2025-10-02

### Fixed
- Corrected default image URL for new artists in ShowArtistsManager
- Enhanced visual consistency in artist displays

---

## [1.6.3] - 2025-09-30

### Added
- **Headliner Tracking** - Mark and track headliners in year-end recap
  - Headliner statistics in personal recap
  - Headliner statistics in group recap
  - Prioritized headliners in top artists list
- **Artist Role Support** - Headliner, Support, and Local artist designations
  - Tabbed interface for viewing artists by position
  - Enhanced artist statistics calculations
- **Default Artist Images** - Visual consistency for all artists

### Changed
- Enhanced artist statistics calculations in Recap API
- Updated RecapPage to display artist appearance counts by role
- Refactored ShowCard and ShowCardSkeleton components for better layout
- Improved RSVP button functionality and user interaction

---

## [1.6.1] - 2025-09-26

### Added
- **Custom Artist Addition** - Add artists not found on Spotify
  - Manual artist entry with custom names
  - Support for artists without Spotify profiles

### Changed
- Enhanced ShowArtistsManager with improved artist display logic
- Updated custom artist text to use HTML entities for quotes
- Removed unused Spotify icon code

---

## [1.6.0] - 2025-09-26

### Added
- **Show Artists Management** - Spotify integration for artist data
  - Search and add artists via Spotify API
  - Display artist images from Spotify
  - Store artist data as JSONB in database
  - Artist role assignment (Headliner/Support)
- **Artist Statistics in Recap** - Track most-seen artists
  - Personal top artists
  - Group top artists
  - Artist diversity metrics
  - Most frequently seen artists
- **Enhanced Recap Page** - Comprehensive artist analytics
  - Top artists by position (Headliner, Support, Local)
  - Tabbed interface for different views
  - Improved data visualization

### Changed
- Removed Spotify and Apple Music URL fields from show forms (moved to show level)
- Updated database schema to include `show_artists` JSONB field
- Added GIN index for `show_artists` field
- Enhanced type definitions for improved type safety
- Migrated to Next.js Image component for artist images

### Fixed
- Release tracking duration terminology (12 weeks → 90 days → 13 weeks)

---

## [1.5.0] - 2025-09-25

### Added
- **Year-end Recap Feature** - Comprehensive analytics and statistics
  - Personal statistics (shows attended, venues visited, etc.)
  - Group statistics with leaderboards
  - Monthly attendance trends with charts
  - Time pattern analysis (busiest month, days of week)
  - Gap analysis (longest breaks, attendance streaks)
  - Venue tracking and most visited venues
  - Artist diversity metrics
- **Recap Page** (`/recap`) - Dedicated analytics page
- **Monthly Trend Charts** - Visual attendance patterns using Recharts
- **Year Selection** - View recaps for any year from 2023 onwards
- **Copy Summary** - Generate and copy personalized year-end summaries

### Changed
- Added `recharts` dependency for data visualization
- Updated versioning script to use ES modules (`.mjs`)
- Improved dark mode detection in RecapChart component
- Enhanced RSVP type safety with `PartialRSVP` type

---

## [1.4.1] - 2025-09-22

### Added
- Ticket URL display in ShowCard component

---

## [1.4.0] - 2025-09-22

### Added
- **Copy Show Info Feature** - One-click copy of show details
  - Formatted text with title, date, venue, and links
  - Mobile-optimized functionality
  - Clean, shareable format

### Changed
- Modified ExportToCalendar button label for clarity
- Enhanced caching strategy in service worker
- Improved service worker functionality

---

## [1.3.1] - 2025-09-21

### Changed
- Conditionally render ExportToCalendar in ShowCard component
- Hide calendar export for shows without complete information

---

## [1.3.0] - 2025-09-21

### Added
- **Calendar Export Feature** - Export shows to calendar apps
  - Google Calendar integration
  - .ics file download for any calendar app
  - Custom event duration (1-6 hours)
  - Proper timezone handling (America/New_York)
- ExportToCalendar component with dual export options

### Removed
- CalendarDemoPage component and demo data
- Unused quick export function

---

## [1.2.1] - 2025-09-18

### Changed
- Enhanced service worker registration
- Refined site manifest for better PWA experience

---

## [1.2.0] - 2025-09-18

### Added
- **Discord Integration** - Bot notifications for show updates
  - Asynchronous notifications for new shows
  - Asynchronous notifications for updated shows
  - Non-blocking notification system
  - Health monitoring and error handling
- **Pagination for Releases API** - Improved performance for large datasets

### Changed
- Updated Discord Bot API URL configuration

---

## [1.1.0] - 2025-09-15

### Added
- **Community Release Radar** - Track new music from artists
  - Spotify API integration for release tracking
  - Artist management (add/remove artists)
  - Release tracking for albums, singles, EPs
  - Automated release checking via cron job
  - GitHub Actions workflow for 4x daily checks (5:01, 11:01, 17:01, 23:01 UTC)
  - Music tab with release feed
  - 13-week release window
- **Artist Search** - Search Spotify for artists
- **Add Artist Modal** - Community-driven artist pool
- **Artists List Modal** - Manage tracked artists
- **Release Cards** - Display new releases with artwork
- **Image Modal** - Full-screen poster and album art viewing
  - Zoom capabilities
  - Improved background and click handling
  - Enhanced accessibility

### Changed
- Updated site manifest name to "EDM Adoption Clinic Show Tracker"
- Migrated all `img` tags to Next.js `Image` component for performance
- Added image domain configuration in `next.config.ts`
- Improved type safety across components and API routes
- Renamed "Releases" tab to "Music" for consistency

### Technical
- New database tables: `artists`, `releases`, `user_artists`
- API endpoints: `/api/artists`, `/api/artists/search`, `/api/releases`, `/api/cron/check-releases`
- Spotify client ID and secret environment variables

---

## [1.0.0] - 2025-09-11

### Added
- **Advanced Filtering System** - Smart RSVP and people filters
  - Filter by status (Going/Maybe/Not Going)
  - Filter by attendees
  - Smart AND logic for multiple selections
  - Radix UI integration for dropdowns
- **MIT License** - Open source under MIT License

### Changed
- Enhanced RSVP filtering logic for complex queries
- Updated README with advanced filtering documentation
- Improved contribution guidelines

### Removed
- Jest configuration and test files (streamlined project)
- Unused Jest dependencies

### Fixed
- Name formatting with limited prefixes for better display

---

## [0.9.0] - 2025-09-10

### Added
- **Poster Upload Feature** - Show poster images
  - Vercel Blob storage integration
  - Image upload in add/edit show modals
  - Image preview in show cards
  - Poster URL field in database
  - File type and size validation (JPEG, PNG, WebP, max 10MB)
- **Google Photos Integration** - Link to show photos
  - Google Photos URL field in shows
  - Photo sharing for past shows
- **Spotify & Apple Music Links** - Music streaming integration
  - Spotify URL field
  - Apple Music URL field
  - Quick links in show cards
- **Theme Toggle** - Dark/light mode support
  - ThemeProvider component
  - System preference detection
  - Manual theme switching
  - Persistent theme preference
  - Consistent UI across all themes

### Changed
- Enhanced accessibility with aria-labels on buttons
- Improved ShowCard layout and styles
- Updated README with new features
- Enhanced image upload button styling
- Better media handling across components

### Technical
- Added `BLOB_READ_WRITE_TOKEN` environment variable
- Vercel Blob SDK integration
- Enhanced component accessibility

---

## [0.8.0] - 2025-09-10

### Added
- **Chunk Load Error Recovery** - Automatic recovery from JS chunk failures
  - Robust error handling in service worker
  - Automatic cache clearing on chunk errors
  - Improved user experience during loading issues
- **Improved Caching Strategy** - Better PWA performance
  - Smart cache invalidation
  - Real-time data for upcoming shows (no caching)
  - Delayed fetching to ensure database updates
- **Cursor Pointer on Buttons** - Better UI feedback

### Changed
- Enhanced show fetching logic with delays
- Updated caching strategy for upcoming shows
- Fixed light/dark mode UI inconsistencies
- Improved ThemeToggle positioning

### Fixed
- Service worker chunk loading issues
- Dark mode text color inconsistencies

---

## [0.7.0] - 2025-09-09

### Added
- **Infinite Scroll for Past Shows** - Efficient pagination
  - Load 20 shows at a time
  - Seamless infinite scroll
  - No duplicates in show list
  - Improved performance for large datasets
- **PWA Features** - Progressive Web App capabilities
  - Service worker for offline functionality
  - App manifest for installation
  - Offline detection and graceful degradation
  - Scroll-to-top functionality
  - Enhanced caching strategy
  - User agent checks for PWA mode
- **Vercel Speed Insights** - Performance monitoring
- **ShowCardSkeleton** - Loading states
  - Smooth skeleton loaders
  - Prevent layout shifts
  - Better perceived performance

### Changed
- Enhanced show fetching logic with type safety
- Improved RSVP handling for past shows
- Refactored ShowCard component RSVP logic
- Updated service worker to version 2
- Immediate activation of new service worker

### Technical
- Better error handling and data validation
- Proper RSVP data format handling
- Type-safe show ID management

---

## [0.6.0] - 2025-09-10

### Added
- **Past Shows Support** - Different RSVP for past events
  - "I was there!" / "Clear" options for past shows
  - Conditional RSVP display based on event date
  - Year display when necessary in time formatting
- **Show Management Improvements**
  - Conditional delete option based on show status
  - Proper handling of edit/delete for past shows
  - Ticket button only for upcoming shows

### Changed
- Enhanced time formatting to include year when needed
- Improved name formatting validation
- Safe RSVP data handling with optional chaining
- Better date validation (removed one-year past restriction)

---

## [0.5.0] - 2025-09-09

### Added
- **Database Schema** - Complete Supabase setup
  - `shows` table with comprehensive fields
  - `rsvps` table with composite primary key
  - Optimized indexes for performance
  - Row Level Security (RLS) policies
- **Pagination for Past Shows** - API-level pagination
  - 20 shows per page
  - Efficient database queries
  - Integrated RSVP data in responses
- **Enhanced README** - PWA features documentation
  - Detailed setup instructions
  - Feature documentation
  - Database setup guide

### Changed
- Refactored RSVP handling for better type safety
- Optimized API responses with integrated RSVP data
- Improved show management UI
- Better RSVP validation and sanitization

### Removed
- Separate database schema file (consolidated into complete setup SQL)

---

## [0.4.0] - 2025-09-09

### Added
- **Smart Time Picker** - Realistic show times
  - Starts at 3:00 PM
  - Cycles to 2:00 AM next day
  - Index-based hour calculation
  - No more scrolling through 3 AM times!
- **RSVP Functionality** - Going/Maybe/Not Going
  - RSVP cards in show components
  - Real-time RSVP updates
  - RSVP fetching logic
  - RSVP status display

### Changed
- Refactored time selection in AddShowModal and EditShowModal
- Improved RSVP data structure

---

## [0.3.0] - 2025-09-09

### Added
- **Password Visibility Toggle** - Show/hide password
- **Loading Skeletons** - Better loading experience
  - ShowCardSkeleton components
  - Smooth loading transitions
- **Password Gate** - Access control
  - Simple shared password system
  - Updated title in PasswordGate component

---

## [0.1.0] - 2025-09-09

### Added
- Initial release of Show Tracker
- **Core Features**
  - Password-protected access
  - Show management (Add/Edit/Delete)
  - Basic RSVP system
  - Next.js 15 App Router
  - Supabase integration
  - TypeScript support
  - Tailwind CSS styling
  - Responsive design

---

## Release Tags

- `v1.6.5` - October 3, 2025 - Toast notifications and show duplication
- `v1.2.1` - September 18, 2025 - Enhanced service worker and manifest
- `v1.1.0` - September 15, 2025 - Community Release Radar and Spotify integration

---

## Migration Notes

### Upgrading to 1.6.0
- Run database migration to add `show_artists` JSONB field
- Add GIN index: `CREATE INDEX idx_shows_artists_gin ON shows USING gin(show_artists);`
- Update environment variables to include Spotify API credentials

### Upgrading to 1.5.0
- No database changes required
- Add `recharts` dependency: `npm install recharts`

### Upgrading to 1.1.0
- Run database migration to create `artists`, `releases`, and `user_artists` tables
- Add Spotify API credentials to environment variables:
  - `SPOTIFY_CLIENT_ID`
  - `SPOTIFY_CLIENT_SECRET`
- Optional: Set up GitHub Actions for automated release checking

### Upgrading to 0.9.0
- Add Vercel Blob storage token to environment variables
- Run database migration to add `poster_url`, `google_photos_url`, `spotify_url`, `apple_music_url` fields

---

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## Contributors

- Tofazzal (Emon Tofazzal) - Creator and primary maintainer

---

## Links

- [Repository](https://github.com/emonhoque/show-tracker)
- [Issues](https://github.com/emonhoque/show-tracker/issues)
- [Pull Requests](https://github.com/emonhoque/show-tracker/pulls)
- [License](LICENSE)
