// The Explore Show Tracker catalog as published to members (WS-K, D-11a). Member-facing text only: this file is in the public
// application repository. It is changed only by an owner-requested publication (docs/v2/EXPLORE-REGISTER.md), never by ordinary
// feature work. WS-L wrote the first guides in families; nothing is published until the first publication checkpoint.
import type { ExploreCatalog } from '@/lib/explore/catalog'
import { figure } from '@/content/explore/figures'

export const exploreCatalog: ExploreCatalog = {
  revision: 1,
  reviewedApp: '2.2.0',
  publishedAt: null,
  categories: [
    { key: 'get-started', title: 'Get started' },
    { key: 'plan-your-shows', title: 'Plan your shows' },
  ],
  guides: [
    // -- Get started ------------------------------------------------------------------------------------------------------------
    {
      key: 'account-sign-in', category: 'get-started', title: 'Your account and signing in',
      summary: 'Your profile, your sign-in email, and signing out of a device.',
      purpose: 'Your account holds your shows, history and settings, and follows you to every device you sign in on.',
      steps: [
        'Open the menu with your initials, top right: Notifications, Explore, Settings, Appearance and Sign out.',
        'In Settings, Account, choose Edit profile to change your photo, name and bio. Other members see these, never your email, tickets or expenses.',
        'To change your sign-in email, enter the new address under Email address. We send a link to the old address and one to the new one; the change happens when you open both.',
        'You need to have signed in within the last 30 minutes to change your email. If you have not, Settings offers to sign you out and back in first.',
        'Sign out ends the session on this device only, after you confirm. Your other devices stay signed in.',
      ],
      example: 'You move to a new email provider. You enter the new address, open both links, and sign in with it from then on.',
      href: '/profile/settings/account', revision: 1, addedIn: 1, status: 'published', audience: 'everyone',
      figures: [
        figure('account-menu', 'The account menu open on the Shows page, listing Notifications, Explore Show Tracker, Settings, Appearance and Sign out.', 'The account menu.'),
        figure('account-settings', 'The Account page in Settings: name, username, member badge, Edit profile and View profile buttons, and the community profile.', 'Settings, Account.'),
      ],
    },
    {
      key: 'install-offline', category: 'get-started', title: 'Install the app and use it offline',
      summary: 'Put Show Tracker on your Home Screen and keep your shows with you without signal.',
      purpose: 'Installed, Show Tracker opens like any other app. With saving on, your upcoming shows stay readable when there is no connection.',
      steps: [
        'Open Settings, Account and choose Install Show Tracker. On an iPhone, tap Share, then Add to Home Screen.',
        'Open Settings, Offline and turn on Save my shows on this device. It keeps your Going, Maybe and Not going shows for the next 30 days, with their set times, your plans and your checklist.',
        'With no signal, open the app as usual and read your saved shows. Update now refreshes them while you are online.',
        'On show day, from the doors until an hour after the last set, the installed app can open on the concert instead of Home. Open to the concert turns that off.',
      ],
      example: 'The venue has no signal. You open Show Tracker from your Home Screen and your set times and checklist are still there.',
      href: '/profile/settings/offline', revision: 1, addedIn: 1, status: 'published', audience: 'everyone',
      figures: [
        figure('install-card', 'The App card in Settings with an Install Show Tracker button.', 'Install from Settings, Account.'),
        figure('offline-settings', 'The Offline page in Settings with Save my shows on this device switched on and two shows saved.', 'Settings, Offline.'),
      ],
    },
    {
      key: 'make-it-yours', category: 'get-started', title: 'Make it yours',
      summary: 'Choose light or dark and one of five color themes.',
      purpose: 'Your appearance follows your account, so every device you sign in on looks the way you chose.',
      steps: [
        'Open Settings, Appearance, or choose Appearance in the account menu.',
        'Pick Light, Dark or System. System follows your device.',
        'Pick a color theme: Monochrome, Blacklight, Lemonade, Crimson or Prism, which is still experimental.',
        'Choose Use default theme to go back to the app’s own.',
      ],
      example: 'You choose Dark and Blacklight for evenings at the venue, and your phone and your laptop both follow.',
      href: '/profile/settings/appearance', revision: 1, addedIn: 1, status: 'published', audience: 'everyone',
      figures: [figure('appearance', 'The Appearance page: Light, Dark and System, then the color themes with a preview of each.', 'Settings, Appearance.')],
    },
    {
      key: 'privacy', category: 'get-started', title: 'Privacy: what others can see',
      summary: 'Decide who sees your spending and your name.',
      purpose: 'Other members never see your expenses. You choose whether amounts are hidden from you until you ask, and whether your name appears on shared artwork.',
      steps: [
        'Open Settings, Privacy.',
        'Under Expense visibility, choose Hidden by default to keep amounts hidden until you choose Reveal on a page, or Always shown.',
        'Choose Include my name or Keep my name out. Your first name can appear on shared show artwork and in Discord reminders when you are Going or went.',
        'Your name, username and bio are visible to other members. Your email, tickets, expenses, goals and bucket list are not.',
      ],
      example: 'You keep amounts hidden by default, so a glance over your shoulder on the train does not show what you spent.',
      href: '/profile/settings/privacy', revision: 1, addedIn: 1, status: 'published', audience: 'everyone',
      figures: [figure('privacy-settings', 'The Privacy page: expense visibility, the choice about your name on artwork and reminders, and links to the policy and terms.', 'Settings, Privacy.')],
    },
    // -- Plan your shows --------------------------------------------------------------------------------------------------------
    {
      key: 'find-shows', category: 'plan-your-shows', title: 'Find shows',
      summary: 'Browse upcoming and past shows, search them all, filter and use the calendar.',
      purpose: 'Shows is the home of every show. Upcoming and Past are grouped under month headings, and search covers the whole history, not just what has loaded.',
      steps: [
        'Open Shows and choose Upcoming, Past or Calendar.',
        'Type in the search box. Every word you type has to match a title, artist, venue or city, and accents do not matter.',
        'Open Filters to narrow by RSVP, tickets and people, and to change the order.',
        'Switch between Detailed and Compact to see more or less on each card.',
        'In Calendar, move between months or weeks and open a day to see its shows.',
      ],
      example: 'You remember a show at the harbor last year. You type harbor in Past and it appears at once, however long ago it was.',
      href: '/shows', revision: 1, addedIn: 1, status: 'published', audience: 'everyone',
      figures: [
        figure('shows-upcoming', 'The Shows page on Upcoming: search, filters, and shows under a December 2026 heading.', 'Upcoming, under month headings.'),
        figure('shows-search', 'The search box with the word harbor typed in, showing the two matching upcoming shows.', 'Search matches titles, artists, venues and cities.'),
        figure('shows-filters', 'The Filters panel open, with RSVP, ticket and date choices and a list of people to filter by.', 'Filters.'),
        figure('shows-past', 'The Past tab with a link to mark past shows you went to, and a past show under a month heading.', 'Past shows.'),
        figure('shows-calendar', 'The Calendar tab showing December 2026 with a tick on the days you are going.', 'Calendar.'),
      ],
    },
    {
      key: 'say-going', category: 'plan-your-shows', title: 'Say you are going',
      summary: 'Mark Going, Maybe or Not going, and see who else is coming.',
      purpose: 'Your answer lets friends see your plan. A Going show also gets the Concert Day view and show-change notifications.',
      steps: [
        'On a show card or the show page, choose Going, Maybe or Not going.',
        'Choose the same answer again to clear it.',
        'Under the buttons, see who else is going or might go. The pencil next to Your ticket records where your ticket stands.',
        'For a show that has already happened, the button reads I went. Choose it to add the show to your history.',
      ],
      example: 'Three friends are going to Saturday’s show. You choose Going and your name joins theirs.',
      href: '/shows', revision: 1, addedIn: 1, status: 'published', audience: 'everyone', demo: 'going',
      figures: [
        figure('going-card', 'A show card with the Going, Maybe and Not going buttons, Going selected, and the names of the members going and maybe.', 'On a show card.'),
        figure('going-page', 'The Your plan section of a show page with Going selected and your ticket status.', 'On the show page.'),
      ],
    },
    {
      key: 'costs-merch', category: 'plan-your-shows', title: 'Costs and merchandise',
      summary: 'Keep track of what a show cost you and the merchandise you bought.',
      purpose: 'Expenses and merchandise are private to you. Amounts stay hidden until you reveal them, so you can open your lists in public.',
      steps: [
        'On a show page, find Your expenses. Choose Add expense, for the ticket or anything else, and Edit expenses to change them later.',
        'Choose Reveal to show the amounts and Hide to cover them again. Settings, Privacy can keep them always shown.',
        'Open Profile, then Merch, to add what you bought, such as a shirt, poster, sticker or flag, with the artist and show it belongs to.',
        'On Merch, search, filter by type and sort. The count of your items stays visible while prices are hidden.',
      ],
      example: 'You add the $52 ticket to a show, then a shirt from the merch table. Your totals are there when you want them and hidden when you do not.',
      href: '/profile/merch', revision: 1, addedIn: 1, status: 'published', audience: 'everyone',
      figures: [
        figure('expenses-hidden', 'The Your expenses section of a show page with the amounts hidden and a Reveal button.', 'Amounts hidden.'),
        figure('expenses-revealed', 'The same section with the amounts shown and a Hide button.', 'After Reveal.'),
        figure('merch', 'The Merch page: item count, hidden total, search, filters and the first items.', 'Merch.'),
      ],
    },
    {
      key: 'groups-sharing', category: 'plan-your-shows', title: 'Groups and sharing',
      summary: 'See a tour, festival or series as one group, and share it.',
      purpose: 'A group collects related shows, such as a tour or a recurring night, on one page with your attendance and tickets counted across it.',
      steps: [
        'In Shows, a card for a group shows its name, dates and how many of its shows you are going to. Open it.',
        'The group page shows how many shows you attended or are going to, how many tickets are secured, and the next stops.',
        'Open the ⋯ menu and choose Share group to send the link. Your phone opens its share sheet, or the link is copied.',
      ],
      example: 'You are going to one stop of a winter tour. You open the group, see the other stop on the list, and share it with a friend.',
      href: '/shows', revision: 1, addedIn: 1, status: 'published', audience: 'everyone',
      figures: [
        figure('group-page', 'A tour group page with its dates, your attended and going counts, tickets secured, and the next stops.', 'A group page.'),
        figure('group-share', 'The group menu open with Share group, Add existing shows and Edit group.', 'Share group.'),
      ],
    },
  ],
  history: [],
}
