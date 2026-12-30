// Reads the transposes off a picture of a sheet. It is PianoReader.csx of the piano in the browser's language, for the pictures the game
// can't open itself: it goes through the lines, looks for the word "transpose" letter by letter, and reads on only where that is.
// What it knows about letters was learned from text in 36 fonts. A change in one of the two belongs into the other too.
const PianoReader = ( () => {
	const Columns = 12, Rows = 16, Cells = Columns * Rows, Inputs = Cells + 4, Hidden = 48, Kinds = 95, FirstLetter = 33, NoLetter = 94;
	const Widest = 1500, Lowest = 6, Highest = 110, Narrow = 96;

	// What the first letter may look like when it isn't seen well, and which letters are digits where there has to be a number
	const Starts = 'Tt7I1fl?+JrY\'"-~^*.,_qFPiLj/|', Letters = 'oODQlI|iSsBZz', Digits = '0000111155822';

	// How many rows are a piece's own, and how many more it has above and below them
	const ReadRows = 2048, ReadAbove = 8, ReadBelow = 150;

	const isDigit = letter => letter >= '0' && letter <= '9';

	let pixels, wide, high, paperRed, paperGreen, paperBlue, contrast, isMarked, top, lineHigh, ink, highs, lefts, rights, sure, looks;
	let hiddenWeights, hiddenBias, kindWeights, kindBias;
	const values = new Float32Array( Inputs ), cells = new Float32Array( Hidden );
	const lowX = new Int32Array( Columns * 2 ), highX = new Int32Array( Columns * 2 ), partX = new Float32Array( Columns * 2 );
	const lowY = new Int32Array( Rows * 2 ), highY = new Int32Array( Rows * 2 ), partY = new Float32Array( Rows * 2 );

	// The lines of a picture that say what to transpose to, in the order they come in. Only the lines that begin between the two rows count
	function readPixels( data, itsWide, itsHigh, from, to, isTop ) {
		pixels = data;
		wide = itsWide;
		high = itsHigh;
		if ( wide < 20 || high < 8 ) return '';
		findPaper();
		findContrast();
		if ( contrast < 50 ) return '';
		markRows();
		ink = new Int32Array( wide * ( Highest + 3 ) );
		learn();

		// How high lines are here
		highs = [];
		for ( let row = 0; highs.length < 5 && row < high; ) row = findLine( row );
		const usual = middle();
		let text = '', isFirst = isTop;
		for ( let row = 0; row < high && row < to; ) {
			row = findLine( row );
			if ( lineHigh === 0 || top < from || top >= to ) continue;
			findPieces();
			let line = readLine( usual );
			if ( line === null && isFirst ) line = readNumber();
			isFirst = false;
			if ( line !== null ) text += line + '\n';
		}
		return text;
	}

	// ---------------------------------------------------------------- the ink

	// The colour there is most of
	function findPaper() {
		const many = new Int32Array( 4096 ), stepX = Math.max( 1, Math.floor( wide / 64 ) ), stepY = Math.max( 1, Math.floor( high / 64 ) );
		const kindOf = at => ( pixels[at] >> 4 ) * 256 + ( pixels[at + 1] >> 4 ) * 16 + ( pixels[at + 2] >> 4 );
		let best = 0;
		for ( let y = 0; y < high; y += stepY )
			for ( let x = 0; x < wide; x += stepX ) {
				const kind = kindOf( ( y * wide + x ) * 4 );
				if ( ++many[kind] > many[best] ) best = kind;
			}
		let red = 0, green = 0, blue = 0, count = 0;
		for ( let y = 0; y < high; y += stepY )
			for ( let x = 0; x < wide; x += stepX ) {
				const at = ( y * wide + x ) * 4;
				if ( kindOf( at ) !== best ) continue;
				red += pixels[at];
				green += pixels[at + 1];
				blue += pixels[at + 2];
				count++;
			}
		count = Math.max( 1, count );
		paperRed = Math.floor( red / count );
		paperGreen = Math.floor( green / count );
		paperBlue = Math.floor( blue / count );
	}

	// How much a colour differs from the paper, whatever colours the sheet is in
	function inkOf( at ) {
		if ( pixels[at + 3] < 128 ) return 0;
		return Math.max( Math.abs( pixels[at] - paperRed ), Math.abs( pixels[at + 1] - paperGreen ), Math.abs( pixels[at + 2] - paperBlue ) );
	}

	// The same for a whole row. Gives back the most of it
	function findInk( y, to ) {
		let most = 0, at = y * wide * 4;
		for ( let x = 0; x < wide; x++, at += 4 ) {
			let red = pixels[at] - paperRed, green = pixels[at + 1] - paperGreen, blue = pixels[at + 2] - paperBlue;
			if ( red < 0 ) red = -red;
			if ( green < 0 ) green = -green;
			if ( blue < 0 ) blue = -blue;
			if ( green > red ) red = green;
			if ( blue > red ) red = blue;
			if ( pixels[at + 3] < 128 ) red = 0;
			if ( red > most ) most = red;
			ink[to + x] = red;
		}
		return most;
	}

	// How strong the ink is where it's strong: more than nine tenths of it. Some of the pixels are enough for that
	function findContrast() {
		const counts = new Int32Array( 256 ), step = Math.max( 1, Math.floor( wide * high / 150000 ) );
		let all = 0;
		for ( let i = 0; i < wide * high; i += step ) {
			const some = inkOf( i * 4 );
			if ( some <= 40 ) continue;
			counts[some]++;
			all++;
		}
		contrast = 0;
		if ( all < 20 ) return;
		for ( let i = 41, below = 0; i < 256; i++ ) {
			below += counts[i];
			if ( below <= all * 0.9 ) continue;
			contrast = i;
			return;
		}
	}

	// Rows that have something in them at one of a few places. Others may have too, but there's one of these in every line
	function markRows() {
		isMarked = new Uint8Array( high );
		const least = Math.floor( contrast * 0.35 );
		for ( let y = 0; y < high; y++ )
			for ( let i = 0; i < Narrow && !isMarked[y]; i++ ) if ( inkOf( ( y * wide + Math.floor( ( i + 0.5 ) * wide / Narrow ) ) * 4 ) > least ) isMarked[y] = 1;
	}

	// Finds the next line from this row on, from the first row with ink to the last one before an empty row. Gives back where to go on.
	// The line has no height when there is none, or when it's something else, such as a picture
	function findLine( from ) {
		lineHigh = 0;
		let marked = from;
		while ( marked < high && !isMarked[marked] ) marked++;
		if ( marked >= high ) return high;

		const least = Math.floor( contrast * 0.35 );
		top = marked;
		while ( top > from && marked - top < Highest && findInk( top - 1, 0 ) > least ) top--;

		// Over a single empty row, such as the one between an i and its dot
		let end = top, empty = 0;
		while ( end < high && end - top < Highest + 2 && empty < 2 ) {
			empty = findInk( end, ( end - top ) * wide ) > least ? 0 : empty + 1;
			end++;
		}

		const itsHigh = end - top - empty;
		if ( itsHigh < Lowest || itsHigh > Highest ) return Math.max( end, marked + 1 );
		lineHigh = itsHigh;
		highs.push( itsHigh );
		return Math.max( end - empty, marked + 1 );
	}

	// How high the lines mostly are that were found so far
	function middle() {
		if ( highs.length === 0 ) return 0;
		const sorted = [ ...highs ].sort( ( a, b ) => a - b );
		return ( sorted[( sorted.length - 1 ) >> 1] + sorted[sorted.length >> 1] ) * 0.5;
	}

	// The parts of a line with empty columns between them, which are mostly its letters
	function findPieces() {
		lefts = [];
		rights = [];
		const has = new Uint8Array( wide ), least = Math.floor( contrast * 0.3 );
		for ( let y = 0; y < lineHigh; y++ )
			for ( let x = 0, at = y * wide; x < wide; x++ ) if ( ink[at + x] > least ) has[x] = 1;
		for ( let x = 0; x < wide; x++ ) {
			if ( !has[x] ) continue;
			let end = x;
			while ( end < wide && has[end] ) end++;
			lefts.push( x );
			rights.push( end );
			x = end;
		}
	}

	const piece = index => trim( ink, wide, lefts[index], 0, rights[index], lineHigh, 0 );

	// Cuts a piece out of a picture, without the empty rows and columns around it. Null when there's nothing in it
	function trim( from, itsWide, left, upper, right, bottom, offset ) {
		const least = Math.floor( contrast * 0.3 );
		let x0 = right, y0 = bottom, x1 = left, y1 = upper;
		for ( let y = upper; y < bottom; y++ )
			for ( let x = left; x < right; x++ ) {
				if ( from[y * itsWide + x] <= least ) continue;
				if ( x < x0 ) x0 = x;
				if ( x >= x1 ) x1 = x + 1;
				if ( y < y0 ) y0 = y;
				y1 = y + 1;
			}
		if ( x1 <= x0 ) return null;
		const part = { wide: x1 - x0, high: y1 - y0, top: offset + y0 - upper };
		part.ink = new Int32Array( part.wide * part.high );
		for ( let y = 0; y < part.high; y++ ) part.ink.set( from.subarray( ( y0 + y ) * itsWide + x0, ( y0 + y ) * itsWide + x1 ), y * part.wide );
		return part;
	}

	// ---------------------------------------------------------------- one letter

	function learn() {
		if ( hiddenWeights ) return;
		const data = new DataView( Uint8Array.from( atob( PianoReaderLearned ), letter => letter.charCodeAt( 0 ) ).buffer );
		hiddenWeights = new Float32Array( Hidden * Inputs );
		hiddenBias = new Float32Array( Hidden );
		kindWeights = new Float32Array( Kinds * Hidden );
		kindBias = new Float32Array( Kinds );
		let at = 0;
		const learnRow = ( weights, row, count, bias ) => {
			const scale = data.getInt32( at, true ) / 16777216;
			bias[row] = data.getInt32( at + 4, true ) / 65536;
			at += 8;
			for ( let i = 0; i < count; i++ ) weights[row * count + i] = data.getInt8( at + i ) * scale;
			at += count;
		};
		for ( let i = 0; i < Hidden; i++ ) learnRow( hiddenWeights, i, Inputs, hiddenBias );
		for ( let i = 0; i < Kinds; i++ ) learnRow( kindWeights, i, Hidden, kindBias );
	}

	// Which letter a piece is, or a question mark. How sure that is, from 0 to 1, is in sure
	function look( part ) {
		looks++;
		findPlaces( part.wide, Columns * 2, lowX, highX, partX );
		findPlaces( part.high, Rows * 2, lowY, highY, partY );
		for ( let row = 0; row < Rows; row++ ) fillRow( part.ink, part.wide, row );
		values[Cells] = Math.min( 1, part.wide / ( 2 * part.high ) );
		values[Cells + 1] = part.high / lineHigh;
		values[Cells + 2] = part.top / lineHigh;
		values[Cells + 3] = ( lineHigh - part.top - part.high ) / lineHigh;

		for ( let i = 0; i < Hidden; i++ ) cells[i] = Math.max( 0, sum( hiddenWeights, i * Inputs, values, Inputs ) + hiddenBias[i] );
		let best = 0, most = -1000000, second = -1000000;
		for ( let i = 0; i < Kinds; i++ ) {
			const value = sum( kindWeights, i * Hidden, cells, Hidden ) + kindBias[i];
			if ( value > most ) {
				second = most;
				most = value;
				best = i;
			} else if ( value > second ) second = value;
		}
		sure = best === NoLetter ? 0 : Math.min( 1, ( most - second ) * 0.25 );
		return best === NoLetter ? '?' : String.fromCharCode( FirstLetter + best );
	}

	function sum( weights, from, some, count ) {
		let all = 0;
		for ( let i = 0; i < count; i++ ) all += weights[from + i] * some[i];
		return all;
	}

	// The places at which a piece is looked at, which are as many for every size of it. Each is between two pixels, and the part is how
	// much the second of them counts
	function findPlaces( size, count, low, upper, part ) {
		for ( let i = 0; i < count; i++ ) {
			const at = ( i + 0.5 ) * size / count - 0.5, first = Math.floor( at );
			part[i] = at - first;
			low[i] = Math.max( first, 0 );
			upper[i] = Math.min( first + 1, size - 1 );
		}
	}

	// One row of the piece at the size that letters are compared at. Every cell is the middle of four places
	function fillRow( from, itsWide, row ) {
		const scale = 0.25 / contrast;
		for ( let column = 0; column < Columns; column++ ) {
			const all = placeAt( from, itsWide, column * 2, row * 2 ) + placeAt( from, itsWide, column * 2 + 1, row * 2 )
				+ placeAt( from, itsWide, column * 2, row * 2 + 1 ) + placeAt( from, itsWide, column * 2 + 1, row * 2 + 1 );
			values[row * Columns + column] = Math.min( 1, all * scale );
		}
	}

	function placeAt( from, itsWide, x, y ) {
		const upper = lowY[y] * itsWide, lower = highY[y] * itsWide, left = lowX[x], right = highX[x], part = partX[x], down = partY[y];
		return ( from[upper + left] * ( 1 - part ) + from[upper + right] * part ) * ( 1 - down ) + ( from[lower + left] * ( 1 - part ) + from[lower + right] * part ) * down;
	}

	// The letters in a piece, mostly one. How sure it is of them is in sure
	function readPiece( part, deep = 0 ) {
		if ( deep === 0 ) looks = 0;
		sure = 0;
		if ( part === null ) return '';
		const letter = look( part );
		if ( letter !== '?' || deep > 3 || looks > 60 ) return letter;
		if ( deep === 0 ) {
			const parts = partsOf( part );
			if ( parts.length > 1 ) {
				let text = '', least = 1;
				for ( const one of parts ) {
					text += readPiece( one, deep + 1 );
					least = Math.min( least, sure );
				}
				sure = least;
				return text;
			}
		}
		return takeApart( part, deep );
	}

	// Letters that touch are taken apart where there is the least between them
	function takeApart( part, deep ) {
		sure = 0;
		if ( part.wide < 0.34 * lineHigh || part.wide < 5 ) return '?';
		const sums = new Int32Array( part.wide );
		for ( let y = 0; y < part.high; y++ )
			for ( let x = 0; x < part.wide; x++ ) sums[x] += part.ink[y * part.wide + x];

		const edge = Math.max( 2, Math.floor( 0.12 * lineHigh ) );
		let best = '?', surest = 0, last = -1;
		for ( let round = 0; round < 5 && looks <= 60; round++ ) {
			// The next best place, from the thinnest one on
			let place = -1;
			for ( let x = edge; x < part.wide - edge; x++ ) {
				if ( sums[x] > sums[x - 1] || sums[x] > sums[x + 1] ) continue;
				if ( last >= 0 && ( sums[x] < sums[last] || sums[x] === sums[last] && x <= last ) ) continue;
				if ( place < 0 || sums[x] < sums[place] ) place = x;
			}
			if ( place < 0 ) break;
			last = place;
			const left = trim( part.ink, part.wide, 0, 0, place, part.high, part.top ), right = trim( part.ink, part.wide, place, 0, part.wide, part.high, part.top );
			if ( left === null || right === null ) continue;
			const letter = look( left );
			if ( letter === '?' ) continue;
			const its = sure, others = readPiece( right, deep + 1 );
			const all = others === '?' ? its * 0.45 : ( its + sure * others.length ) / ( 1 + others.length );
			if ( all <= surest ) continue;
			surest = all;
			best = letter + others;
		}
		sure = surest;
		return best;
	}

	// The parts of a piece that don't touch, though they are above each other, such as the r under the arm of a T. The dot of an i stays
	// with it. Empty when it's all one
	function partsOf( part ) {
		const mark = new Int32Array( part.wide * part.high ), stack = new Int32Array( part.wide * part.high ), boxes = [];
		for ( let x = 0; x < part.wide; x++ )
			for ( let y = 0; y < part.high; y++ )
				if ( mark[y * part.wide + x] === 0 && part.ink[y * part.wide + x] > contrast * 0.5 ) boxes.push( fill( part, mark, stack, x, y, boxes.length + 1 ) );
		const count = boxes.length, found = [];
		if ( count < 2 ) return found;

		// Those above each other belong together
		const group = boxes.map( ( box, i ) => i );
		for ( let i = 0; i < count; i++ )
			for ( let k = 0; k < i; k++ ) {
				const one = boxes[i], other = boxes[k], over = Math.min( one[2], other[2] ) - Math.max( one[0], other[0] ) + 1;
				if ( over <= 0.6 * ( Math.min( one[2] - one[0], other[2] - other[0] ) + 1 ) || Math.min( one[3], other[3] ) >= Math.max( one[1], other[1] ) ) continue;
				const old = group[i], now = group[k];
				for ( let n = 0; n < count; n++ ) if ( group[n] === old ) group[n] = now;
			}

		// From left to right. They were found in that order
		for ( let i = 0; i < count; i++ ) {
			if ( group[i] < 0 ) continue;
			const alone = only( part, mark, group, group[i] ), done = group[i];
			for ( let n = i; n < count; n++ ) if ( group[n] === done ) group[n] = -1 - done;
			if ( alone !== null ) found.push( alone );
		}
		return found.length < 2 ? [] : found;
	}

	// Marks everything that is connected with this place. Gives back its box
	function fill( part, mark, stack, x, y, number ) {
		const box = [ x, y, x, y ], least = contrast * 0.5;
		let count = 1;
		stack[0] = y * part.wide + x;
		mark[stack[0]] = number;
		while ( count > 0 ) {
			const at = stack[--count], atX = at % part.wide, atY = Math.floor( at / part.wide );
			if ( atX < box[0] ) box[0] = atX;
			if ( atY < box[1] ) box[1] = atY;
			if ( atX > box[2] ) box[2] = atX;
			if ( atY > box[3] ) box[3] = atY;
			for ( let near = 0; near < 9; near++ ) {
				const nearX = atX + near % 3 - 1, nearY = atY + Math.floor( near / 3 ) - 1;
				if ( nearX < 0 || nearY < 0 || nearX >= part.wide || nearY >= part.high ) continue;
				const next = nearY * part.wide + nearX;
				if ( mark[next] !== 0 || part.ink[next] <= least ) continue;
				mark[next] = number;
				stack[count++] = next;
			}
		}
		return box;
	}

	// A piece with only the ink of one group of parts, and the soft edge around that
	function only( part, mark, group, wanted ) {
		const some = new Int32Array( part.wide * part.high ), isIn = number => number > 0 && group[number - 1] === wanted;
		for ( let y = 0; y < part.high; y++ )
			for ( let x = 0; x < part.wide; x++ ) {
				const at = y * part.wide + x;
				const isOwn = mark[at] !== 0 ? isIn( mark[at] ) : x > 0 && isIn( mark[at - 1] ) || x + 1 < part.wide && isIn( mark[at + 1] )
					|| y > 0 && isIn( mark[at - part.wide] ) || y + 1 < part.high && isIn( mark[at + part.wide] );
				if ( isOwn ) some[at] = part.ink[at];
			}
		return trim( some, part.wide, 0, 0, part.wide, part.high, part.top );
	}

	// ---------------------------------------------------------------- one line

	// What the line says from the word on, or null when the word isn't in it
	function readLine( usual ) {
		const size = Math.max( lineHigh, 0.92 * usual );

		// In some fonts there is more room between letters, so when it isn't found it could be in pieces
		for ( let round = 0; round < 2; round++ ) {
			const gap = ( round === 0 ? 0.24 : 0.44 ) * size;
			for ( let at = 0; at < lefts.length; ) {
				const end = endOfWord( at, gap );
				if ( rights[end - 1] - lefts[at] < 2.1 * size || end - at > 24 ) {
					at = end;
					continue;
				}
				let word = readPiece( piece( at ) );
				if ( word !== '' && Starts.includes( word[0] ) ) {
					for ( let i = at + 1; i < end; i++ ) word += readPiece( piece( i ) );
					const length = wordLength( word );
					if ( seems( word.slice( 0, length ) ) ) {
						let before = '', after = word.slice( length );
						for ( let i = at - 1; i >= 0 && at - i <= 4 && ( i === at - 1 || lefts[i + 1] - rights[i] <= gap ); i-- ) before = readPiece( piece( i ) ) + before;
						for ( let i = end; i < Math.min( lefts.length, end + 16 ); i++ ) {
							const next = readPiece( piece( i ) ), room = lefts[i] - rights[i - 1];
							if ( room > gap && !( room < gap + 0.14 * size && couldBeDigit( after.at( -1 ) ) && couldBeDigit( next[0] ) ) ) after += ' ';
							after += next;
						}
						return before + ' Transpose ' + numbers( after );
					}
				}
				at = end;
			}
		}
		return null;
	}

	// A number all by itself at the top of a sheet
	function readNumber() {
		const count = lefts.length;
		if ( count === 0 || count > 4 || rights[count - 1] - lefts[0] >= 2.4 * lineHigh ) return null;
		let text = '';
		for ( let i = 0; i < count; i++ ) text += readPiece( piece( i ) );
		text = numbers( text );
		return text.startsWith( '+' ) || text.startsWith( '-' ) ? text : null;
	}

	function endOfWord( at, gap ) {
		let end = at + 1;
		while ( end < lefts.length && lefts[end] - rights[end - 1] <= gap ) end++;
		return end;
	}

	const couldBeDigit = letter => letter !== undefined && ( isDigit( letter ) || Letters.includes( letter ) );

	// Where the word ends, when what follows it isn't apart from it
	function wordLength( text ) {
		for ( let i = 5; i < text.length; i++ ) if ( ':=+('.includes( text[i] ) || text[i] === '-' && i > 6 ) return i;
		return text.length;
	}

	// "Transpose" or "transposition", also with a few wrong letters
	function seems( text ) {
		let word = text.replace( /[^A-Za-z0-9]/g, '' );
		if ( word.length < 5 || word.length > 15 || word.replace( /[0-9]/g, '' ).length < 4 ) return false;
		word = word.toLowerCase().replace( /0/g, 'o' ).replace( /5/g, 's' ).replace( /1/g, 'i' ).replace( /8/g, 's' );
		if ( word.includes( 'nspos' ) || word === 'trans' || word === 'transp' || word.includes( 'spose' ) ) return true;
		if ( word[0] !== 't' ) return false;
		if ( word.length >= 7 && ( distance( word.slice( 0, 9 ), 'transpose' ) <= 3 || word.length > 9 && distance( word.slice( 0, 13 ), 'transposition' ) <= 4 ) ) return true;
		return distance( word.slice( 0, 9 ), 'transpose' ) <= 2 || distance( word.slice( 0, 13 ), 'transposition' ) <= 3 || distance( word, 'transposed' ) <= 2;
	}

	// How many letters have to be changed, added or taken away to make one word of the other
	function distance( one, other ) {
		let last = Array.from( { length: other.length + 1 }, ( x, i ) => i );
		for ( let i = 1; i <= one.length; i++ ) {
			const now = [ i ];
			for ( let k = 1; k <= other.length; k++ ) now[k] = Math.min( last[k] + 1, now[k - 1] + 1, last[k - 1] + ( one[i - 1] === other[k - 1] ? 0 : 1 ) );
			last = now;
		}
		return last[other.length];
	}

	// What follows the word, with digits where letters were seen but there can only be a number
	function numbers( text ) {
		const words = text.split( ' ' );

		// The end of the word, when it was in pieces
		for ( let i = 0; i < Math.min( 2, words.length ); i++ ) {
			if ( !words[i].replace( /:+$/, '' ).toLowerCase().endsWith( 'on' ) ) continue;
			words.splice( i, 1 );
			break;
		}
		return words.map( number ).join( ' ' );
	}

	function number( word ) {
		if ( word === 'o' || word === 'O' || word === 'D' || word === 'Q' ) return '0';
		if ( word.toLowerCase() === 'byo' ) return 'by 0';
		let isNumber = false;
		for ( const letter of word ) {
			if ( isDigit( letter ) || letter === '+' || letter === '-' ) isNumber = true;
			else if ( !Letters.includes( letter ) && !'()#,;/.'.includes( letter ) ) return word;
		}
		return isNumber ? [ ...word ].map( letter => Letters.includes( letter ) ? Digits[Letters.indexOf( letter )] : letter ).join( '' ) : word;
	}

	return { readPixels, Widest, ReadRows, ReadAbove, ReadBelow };
} )();

// For each of its cells the scale and the bias as whole numbers of four bytes, and then one byte for each weight
const PianoReaderLearned = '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';
