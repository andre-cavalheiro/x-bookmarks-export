import readline from 'node:readline';
import { Writable } from 'node:stream';

/** Asks a question in the terminal without echoing the answer (it's a login key, and it's long). */
export function askHidden(question, { input = process.stdin, output = process.stderr } = {}) {
	return new Promise((resolve) => {
		let muted = false;
		const gate = new Writable({
			write(chunk, encoding, callback) {
				if (!muted) output.write(chunk, encoding);
				callback();
			},
		});
		const rl = readline.createInterface({ input, output: gate, terminal: true });
		rl.question(question, (answer) => {
			rl.close();
			output.write('\n');
			resolve(answer);
		});
		muted = true; // the question itself has been printed; hide everything typed after it
	});
}

/** Reads everything piped into stdin, e.g. `echo "$KEY" | x-bookmarks-export`. */
export async function readAllStdin(input = process.stdin) {
	let text = '';
	input.setEncoding('utf8');
	for await (const chunk of input) text += chunk;
	return text;
}
