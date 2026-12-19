// A stand-in for X, shaped like the real GraphQL responses Rettiwt parses.
//
// Tests plug `fakeX(...)` into a real Rettiwt instance (replacing only its network call), so everything
// after the HTTP request — cursor extraction, tweet parsing, long-text handling, toJSON() — is Rettiwt's real code.

export const LONG_TEXT = 'This is a long post that X only shows in full inside note_tweet. '.repeat(8).trim(); // > 280 chars

export function rawTweet({ id, text = `tweet ${id}`, longText, author = 'alice' }) {
	return {
		__typename: 'Tweet',
		rest_id: id,
		core: {
			user_results: {
				result: {
					rest_id: author === 'alice' ? '42' : '43',
					is_blue_verified: false,
					core: { screen_name: author, name: author.toUpperCase(), created_at: 'Mon Jan 01 00:00:00 +0000 2018' },
					legacy: {
						screen_name: author,
						name: author.toUpperCase(),
						description: '',
						following: false,
						followed_by: false,
						favourites_count: 1,
						followers_count: 2,
						friends_count: 3,
						statuses_count: 4,
						pinned_tweet_ids_str: [],
						profile_image_url_https: `https://pbs.twimg.com/${author}.png`,
					},
				},
			},
		},
		legacy: {
			conversation_id_str: id,
			created_at: 'Tue Mar 05 12:00:00 +0000 2024',
			// X cuts the text of long posts here and puts the real text in note_tweet.
			full_text: longText ? `${longText.slice(0, 270)}… https://t.co/abc` : text,
			lang: 'en',
			quote_count: 0,
			reply_count: 1,
			retweet_count: 2,
			favorite_count: 3,
			bookmark_count: 4,
			entities: { hashtags: [{ text: 'tag' }], urls: [{ expanded_url: 'https://example.com' }], user_mentions: [{ screen_name: 'bob' }] },
		},
		note_tweet: longText ? { note_tweet_results: { result: { text: longText } } } : undefined,
		views: { count: '10' },
	};
}

const tweetEntry = (tweet) => ({
	entryId: `tweet-${tweet.rest_id}`,
	content: { entryType: 'TimelineTimelineItem', itemContent: { __typename: 'TimelineTweet', tweet_results: { result: tweet } } },
});

const bottomCursor = (value) => ({
	entryId: `cursor-bottom-${value}`,
	content: { __typename: 'TimelineTimelineCursor', cursorType: 'Bottom', value },
});

const timelineBody = (tweets, cursor) => ({
	data: {
		bookmark_timeline_v2: {
			timeline: { instructions: [{ type: 'TimelineAddEntries', entries: [...tweets.map(tweetEntry), bottomCursor(cursor)] }] },
		},
	},
});

const foldersBody = (folders, nextCursor) => ({
	data: {
		viewer: {
			user_results: {
				result: {
					bookmark_collections_slice: { items: folders.map(({ id, name }) => ({ id, name })), slice_info: { next_cursor: nextCursor } },
				},
			},
		},
	},
});

/**
 * @param {object} spec
 * @param {object[]} spec.tweets      Raw tweets known to the fake, see rawTweet().
 * @param {string[]} spec.bookmarkIds Ids in the "all bookmarks" list, newest bookmark first.
 * @param {{id: string, name: string, tweetIds: string[]}[]} [spec.folders]
 * @param {number} [spec.pageSize]
 * @param {(resource: string, args: object) => Error | undefined} [spec.failWhen]
 * @returns an object with a Rettiwt-compatible `request` function, and the log of requests it received.
 */
export function fakeX({ tweets, bookmarkIds, folders = [], pageSize = 2, failWhen = () => undefined }) {
	const byId = new Map(tweets.map((tweet) => [tweet.rest_id, tweet]));
	const requests = [];

	// Like the real thing, every page carries a "bottom" cursor, even the last one;
	// asking for that cursor yields an empty page that points at itself.
	function page(ids, cursor) {
		const start = cursor ? Number(cursor.split(':')[1]) : 0;
		const slice = ids.slice(start, start + pageSize);
		return { tweets: slice.map((id) => byId.get(id)), next: `after:${start + slice.length}` };
	}

	async function request(resource, args) {
		requests.push({ resource, ...args });
		const failure = failWhen(resource, args);
		if (failure) throw failure;

		if (resource === 'USER_BOOKMARKS') {
			const { tweets: slice, next } = page(bookmarkIds, args.cursor);
			return { data: timelineBody(slice, next) };
		}
		if (resource === 'USER_BOOKMARK_FOLDERS') {
			return { data: foldersBody(folders, '') };
		}
		if (resource === 'USER_BOOKMARK_FOLDER_TWEETS') {
			const folder = folders.find((candidate) => candidate.id === args.id);
			const { tweets: slice, next } = page(folder.tweetIds, args.cursor);
			return { data: timelineBody(slice, next) };
		}
		throw new Error(`fakeX does not know ${resource}`);
	}

	return { request, requests };
}
