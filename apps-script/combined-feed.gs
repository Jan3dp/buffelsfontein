// Gereformeerde Kerk Gobabis combined feed
// Keep this as the only Apps Script file with doGet(e).
// Web app routes:
//   /exec?feed=youtube
//   /exec?feed=newsletters
//   /exec?feed=leesstof
//   /exec?feed=lees&id=FILE_ID   (one HTML file, only from a Leesstof theme folder)
//
// Manual testing:
//   Run testYouTubeFeed_()
//   Run testNewsletterFeed_()
//   Run testLeesstofFeed_()
//   Run toetsPreke()

const CHANNEL_ID = 'UCqYlRWltvAJaUrrbKyiIYsw';
const NEWSLETTER_FOLDER_ID = '15JL3P9Zzy0uiS6Skk__1yFooEcGAi5gl';
const LEESSTOF_FOLDER_ID = '1BPUuMvxQSjrc_zviu24URLujCOZwCv2A';
const CACHE_SECONDS = 30 * 60;
const MAX_YOUTUBE_RESULTS = 24;
const MAX_NEWSLETTER_RESULTS = 50;
const MAX_LEESSTOF_ITEMS_PER_CATEGORY = 80;
const LEESSTOF_CACHE_SECONDS = 5 * 60;
// The Leesstof theme folder with this name holds the sermons.
const PREKE_SLUG = 'preke';
const MAX_PREKE_ITEMS = 200;

function doGet(e) {
  const feed = String((e && e.parameter && e.parameter.feed) || 'youtube').toLowerCase();
  let data;

  if (feed === 'newsletters') {
    data = getNewsletterFeed_(false);
  } else if (feed === 'leesstof') {
    data = getLeesstofFeed_(false);
  } else if (feed === 'lees') {
    data = getHtmlPage_(String((e && e.parameter && e.parameter.id) || ''));
  } else {
    data = getYouTubeFeed_(false);
  }

  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

function testYouTubeFeed_() {
  console.log(JSON.stringify(getYouTubeFeed_(true), null, 2));
}

function testNewsletterFeed_() {
  console.log(JSON.stringify(getNewsletterFeed_(true), null, 2));
}

function testLeesstofFeed_() {
  console.log(JSON.stringify(getLeesstofFeed_(true), null, 2));
}

// No underscore at the end, so that it shows in the Apps Script Run menu.
function toetsPreke() {
  const theme = getLeesstofFeed_(true).categories.filter(function(category) {
    return category.slug === PREKE_SLUG;
  })[0];

  if (!theme) {
    console.log('FOUT: daar is nie \'n vouer met die naam Preke in die Leesstof-vouer nie.');
    return;
  }

  console.log('REG: die vouer Preke het ' + theme.count + ' preke.');
  theme.items.forEach(function(item) {
    console.log(item.date + '  ' + item.title + '  (' + item.fileType + ')');
  });
}

function getYouTubeFeed_(skipCache) {
  const cached = getCached_('youtube-feed', skipCache);
  if (cached) return cached;

  const apiKey = PropertiesService.getScriptProperties().getProperty('YOUTUBE_API_KEY');
  if (!apiKey) return { updatedAt: now_(), videos: [], error: 'Missing YOUTUBE_API_KEY script property.' };

  const uploadsPlaylistId = getUploadsPlaylistId_(apiKey);
  const videos = getPlaylistVideos_(apiKey, uploadsPlaylistId);

  const output = {
    updatedAt: now_(),
    channelId: CHANNEL_ID,
    uploadsPlaylistId: uploadsPlaylistId,
    count: videos.length,
    videos: videos
  };

  putCached_('youtube-feed', output);
  return output;
}

function getNewsletterFeed_(skipCache) {
  const cached = getCached_('newsletter-feed', skipCache);
  if (cached) return cached;

  const folder = DriveApp.getFolderById(NEWSLETTER_FOLDER_ID);
  const files = folder.getFiles();
  const items = [];
  let scanned = 0;

  while (files.hasNext()) {
    const file = files.next();
    scanned++;

    const mimeType = file.getMimeType();
    const name = file.getName();

    if (!isReadableDocument_(mimeType, name)) continue;
    items.push(toDriveItem_(file));
  }

  items.sort(sortByUpdatedDesc_);

  const output = {
    updatedAt: now_(),
    folderId: NEWSLETTER_FOLDER_ID,
    scanned: scanned,
    count: items.length,
    latest: items[0] || null,
    items: items.slice(0, MAX_NEWSLETTER_RESULTS)
  };

  putCached_('newsletter-feed', output);
  return output;
}

function getLeesstofFeed_(skipCache) {
  const cached = getCached_('leesstof-feed', skipCache);
  if (cached) return cached;

  const root = DriveApp.getFolderById(LEESSTOF_FOLDER_ID);
  const folders = root.getFolders();
  const categories = [];
  let categoryCount = 0;
  let itemCount = 0;
  let scanned = 0;

  while (folders.hasNext()) {
    const folder = folders.next();
    categoryCount++;

    const isPreke = slugify_(folder.getName()) === PREKE_SLUG;
    const items = getReadableItemsInFolder_(folder, isPreke);
    scanned += items.scanned;
    itemCount += items.items.length;

    categories.push({
      id: folder.getId(),
      title: folder.getName(),
      slug: slugify_(folder.getName()),
      url: folder.getUrl(),
      count: items.items.length,
      items: items.items.slice(0, isPreke ? MAX_PREKE_ITEMS : MAX_LEESSTOF_ITEMS_PER_CATEGORY)
    });
  }

  categories.sort(function(a, b) {
    return a.title.localeCompare(b.title);
  });

  const output = {
    updatedAt: now_(),
    folderId: LEESSTOF_FOLDER_ID,
    folderUrl: root.getUrl(),
    scanned: scanned,
    categoryCount: categoryCount,
    itemCount: itemCount,
    categories: categories
  };

  putCached_('leesstof-feed', output, LEESSTOF_CACHE_SECONDS);
  return output;
}

// Returns one HTML file. The folder check matters: without it anybody could
// use this address to read other files in the owner's Google Drive.
function getHtmlPage_(id) {
  const notFound = { feed: 'lees', error: 'Nie gevind nie.' };
  if (!/^[A-Za-z0-9_-]{15,}$/.test(id)) return notFound;

  try {
    const file = DriveApp.getFileById(id);
    if (file.isTrashed() || !isInLeesstofTheme_(file)) return notFound;
    if (!isHtmlFile_(file.getMimeType(), file.getName())) return notFound;

    return {
      feed: 'lees',
      id: id,
      title: toDatedItem_(file).title,
      fileName: file.getName(),
      html: file.getBlob().getDataAsString('UTF-8')
    };
  } catch (error) {
    return notFound;
  }
}

function isInLeesstofTheme_(file) {
  const themes = file.getParents();
  while (themes.hasNext()) {
    const roots = themes.next().getParents();
    while (roots.hasNext()) {
      if (roots.next().getId() === LEESSTOF_FOLDER_ID) return true;
    }
  }
  return false;
}

function isHtmlFile_(mimeType, name) {
  return mimeType === 'text/html' || /\.html?$/i.test(String(name || ''));
}

// For sermons: a date in the file name (2026-12-31) is the sermon's date and is
// left out of the title. Without one, the upload date is used.
function toDatedItem_(file) {
  const item = toDriveItem_(file);
  const created = file.getDateCreated();
  const found = item.fileName.match(/(20\d\d)[-_. ]?(0[1-9]|1[0-2])[-_. ]?(0[1-9]|[12]\d|3[01])(?!\d)/);

  if (found) item.title = cleanTitle_(item.fileName.replace(found[0], ' ')) || 'Preek';
  item.date = found
    ? found[1] + '-' + found[2] + '-' + found[3]
    : Utilities.formatDate(created, 'Africa/Johannesburg', 'yyyy-MM-dd');
  item.createdAt = created.toISOString();
  return item;
}

// Newest sermon first. Two on one day: the last one uploaded first.
function sortByDateDesc_(a, b) {
  return b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt);
}

function getReadableItemsInFolder_(folder, isPreke) {
  const files = folder.getFiles();
  const items = [];
  let scanned = 0;

  while (files.hasNext()) {
    const file = files.next();
    scanned++;

    const mimeType = file.getMimeType();
    const name = file.getName();

    if (!isReadableDocument_(mimeType, name) && !isHtmlFile_(mimeType, name)) continue;
    items.push(isPreke ? toDatedItem_(file) : toDriveItem_(file));
  }

  items.sort(isPreke ? sortByDateDesc_ : sortByTitleAsc_);
  return { scanned: scanned, items: items };
}

function isReadableDocument_(mimeType, name) {
  const lowerName = String(name || '').toLowerCase();
  return mimeType === MimeType.PDF
    || mimeType === MimeType.GOOGLE_DOCS
    || mimeType === MimeType.MICROSOFT_WORD
    || lowerName.endsWith('.pdf')
    || lowerName.endsWith('.doc')
    || lowerName.endsWith('.docx');
}

function toDriveItem_(file) {
  const id = file.getId();
  const name = file.getName();
  const mimeType = file.getMimeType();
  const updated = file.getLastUpdated();
  const lowerName = name.toLowerCase();
  const isPdf = mimeType === MimeType.PDF || lowerName.endsWith('.pdf');
  const isGoogleDoc = mimeType === MimeType.GOOGLE_DOCS;

  return {
    id: id,
    title: cleanTitle_(name),
    fileName: name,
    mimeType: mimeType,
    fileType: getFileTypeLabel_(mimeType, name),
    date: Utilities.formatDate(updated, 'Africa/Johannesburg', 'yyyy-MM-dd'),
    updatedAt: updated.toISOString(),
    url: file.getUrl(),
    viewerUrl: isPdf ? 'https://drive.google.com/file/d/' + id + '/preview' : file.getUrl(),
    canPreview: isPdf || isGoogleDoc,
    isHtml: isHtmlFile_(mimeType, name)
  };
}

function getFileTypeLabel_(mimeType, name) {
  const lowerName = String(name || '').toLowerCase();
  if (isHtmlFile_(mimeType, name)) return 'Webblad';
  if (mimeType === MimeType.PDF || lowerName.endsWith('.pdf')) return 'PDF';
  if (mimeType === MimeType.GOOGLE_DOCS) return 'Google Doc';
  if (mimeType === MimeType.MICROSOFT_WORD || lowerName.endsWith('.doc') || lowerName.endsWith('.docx')) return 'Word';
  return 'Dokument';
}

function sortByUpdatedDesc_(a, b) {
  return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
}

function sortByTitleAsc_(a, b) {
  return a.title.localeCompare(b.title);
}

function getUploadsPlaylistId_(apiKey) {
  const data = fetchJson_('https://www.googleapis.com/youtube/v3/channels'
    + '?part=contentDetails'
    + '&id=' + encodeURIComponent(CHANNEL_ID)
    + '&key=' + encodeURIComponent(apiKey));

  if (!data.items || !data.items[0]) throw new Error('Could not find YouTube channel: ' + CHANNEL_ID);
  return data.items[0].contentDetails.relatedPlaylists.uploads;
}

function getPlaylistVideos_(apiKey, playlistId) {
  const data = fetchJson_('https://www.googleapis.com/youtube/v3/playlistItems'
    + '?part=snippet,contentDetails'
    + '&maxResults=' + MAX_YOUTUBE_RESULTS
    + '&playlistId=' + encodeURIComponent(playlistId)
    + '&key=' + encodeURIComponent(apiKey));

  return (data.items || [])
    .map(function(item) {
      const snippet = item.snippet || {};
      const thumbnails = snippet.thumbnails || {};
      const thumb = thumbnails.maxres || thumbnails.high || thumbnails.medium || thumbnails.default || {};
      const videoId = (snippet.resourceId && snippet.resourceId.videoId) || (item.contentDetails && item.contentDetails.videoId);

      return {
        videoId: videoId,
        title: snippet.title || 'Preek',
        description: snippet.description || '',
        publishedAt: snippet.publishedAt || '',
        thumbnail: thumb.url || '',
        url: 'https://www.youtube.com/watch?v=' + videoId
      };
    })
    .filter(function(video) {
      return video.videoId && video.title !== 'Private video' && video.title !== 'Deleted video';
    });
}

function fetchJson_(url) {
  const response = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  const code = response.getResponseCode();
  const text = response.getContentText();
  if (code < 200 || code >= 300) throw new Error('API error ' + code + ': ' + text);
  return JSON.parse(text);
}

function cleanTitle_(name) {
  return String(name || '')
    .replace(/\.pdf$/i, '')
    .replace(/\.docx?$/i, '')
    .replace(/\.html?$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function slugify_(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'leesstof';
}

function now_() {
  return new Date().toISOString();
}

function getCached_(key, skipCache) {
  if (skipCache) return null;
  const cached = CacheService.getScriptCache().get(key);
  return cached ? JSON.parse(cached) : null;
}

function putCached_(key, value, seconds) {
  try {
    CacheService.getScriptCache().put(key, JSON.stringify(value), seconds || CACHE_SECONDS);
  } catch (error) {
    // Apps Script refuses values over 100 KB. The feed then simply runs without a cache.
    console.warn('Not cached: ' + key);
  }
}
