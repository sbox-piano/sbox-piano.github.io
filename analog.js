// Computer keyboards that know how far down each key is. This finds out how fast a key goes down, and tells struck() when it does: the key's
// number in the USB standard and its strength from 1 to 127. Only for keys that play notes, and only while the game says that they are played
// there. It stops as soon as something is typed anywhere else, and nothing is kept for longer than a moment.
//
// How these keyboards write their reports is known from AnalogSense.js (https://github.com/AnalogSense/JavaScript-SDK, MIT licence, Copyright
// (c) 2024 Calamity, Inc.) and its sister https://github.com/AnalogSense/universal-analog-plugin. None of their code is in here. They know
// more keyboards, but those have to be asked for one or four keys after the other, and that takes too long for music.
const PianoAnalog = ( () => {
	// The keys that play notes, and the signs beside them, which are letters in some countries
	const rows = [ '1234567890-=', 'qwertyuiop[]', "asdfghjkl;'", 'zxcvbnm,./' ];
	const signs = { '-': 45, '=': 46, '[': 47, ']': 48, ';': 51, "'": 52, ',': 54, '.': 55, '/': 56 };
	const usageOf = sign => signs[sign] ?? ( /[a-z]/.test( sign ) ? sign.charCodeAt( 0 ) - 93 : sign === '0' ? 39 : 29 + Number( sign ) );
	const names = new Map( rows.flatMap( row => [ ...row ] ).map( sign => [ usageOf( sign ), sign.toUpperCase() ] ) );

	// Some keyboards have numbers of their own for the keys, which go up along each row from these
	const tableFrom = starts => new Map( rows.flatMap( ( row, i ) => [ ...row ].map( ( sign, k ) => [ starts[i] + k, usageOf( sign ) ] ) ) );
	const razer = tableFrom( [ 0x02, 0x11, 0x1f, 0x2e ] ), drunkDeer = tableFrom( [ 22, 43, 64, 86 ] ), redragon = tableFrom( [ 15, 29, 43, 56 ] );
	const small = tableFrom( [ 16, 31, 46, 62 ] ), middle = tableFrom( [ 17, 33, 49, 66 ] ), large = tableFrom( [ 20, 39, 58, 78 ] );
	const keychrons = new Map( [ [ 0x0b10, small ], [ 0x0b11, small ], [ 0x0b12, small ], [ 0x0610, small ], [ 0x0611, small ], [ 0x0b30, middle ],
		[ 0x0e20, middle ], [ 0x0e21, middle ], [ 0x0e22, middle ], [ 0x0b50, large ] ] );

	const uses = page => device => device.collections.some( one => one.usagePage === page );
	const sends = id => device => device.collections.some( one => one.inputReports?.some( report => report.reportId === id ) );

	// Each gives the depths of the keys that are down, from 0 to 1 by their numbers. What isn't in there is up
	const pairs = ( data, size, table ) => {
		const down = new Map();
		for ( let i = 0; i + 1 < data.byteLength && data.getUint8( i ); i += size ) down.set( table.get( data.getUint8( i ) ), data.getUint8( i + 1 ) / 255 );
		return down;
	};
	const families = [
		{
			filters: [ { vendorId: 0x31e3, usagePage: 0xff53 } ], fits: uses( 0xff53 ),
			read( data ) {
				const down = new Map();
				for ( let i = 0; i + 4 <= data.byteLength; i += 4 ) {
					const parts = data.getUint8( i + 2 ), usage = ( parts >> 2 & 15 ) << 8 | data.getUint8( i + 1 );
					if ( !usage ) break;
					down.set( usage, ( data.getUint8( i + 3 ) << 2 | parts >> 6 ) / 1023 );
				}
				return down;
			}
		},
		{
			filters: [ { vendorId: 0x31e3, usagePage: 0xff54 }, { vendorId: 0x03eb, productId: 0xff01, usagePage: 0xff54 }, { vendorId: 0x03eb, productId: 0xff02, usagePage: 0xff54 } ],
			fits: uses( 0xff54 ),
			read( data ) {
				const down = new Map();
				for ( let i = 0; i + 3 <= data.byteLength; i += 3 ) {
					const usage = data.getUint16( i );
					if ( !usage ) break;
					down.set( usage, data.getUint8( i + 2 ) / 255 );
				}
				return down;
			}
		},
		{
			filters: [ 0x0266, 0x0282 ].map( productId => ( { vendorId: 0x1532, productId } ) ), fits: sends( 7 ), about: 'Razer Synapse has to run for this one.',
			read: ( data, id ) => id === 7 ? pairs( data, 2, razer ) : null
		},
		{
			filters: [ 0x02a6, 0x02a7, 0x02b0 ].map( productId => ( { vendorId: 0x1532, productId } ) ), fits: sends( 11 ), about: 'Razer Synapse has to run for this one.',
			read: ( data, id ) => id === 11 ? pairs( data, 3, razer ) : null
		},
		{
			filters: [ { vendorId: 0x19f5, usagePage: 1, usage: 0 } ], fits: uses( 1 ),

			// One key at a time, so the others stay as they are. The depth is in one of two places, and they don't all fill both
			read( data, id, one ) {
				if ( data.byteLength < 8 || data.getUint8( 0 ) !== 0xa0 ) return null;
				const kind = one.device.productId, isNew = kind === 0x6132 && data.byteLength >= 16, first = data.getUint16( 4 );
				const [ way, most ] = isNew ? [ data.getUint16( 6 ), data.getUint16( 14 ) ]
					: first ? [ first, kind === 0x6120 || kind === 0xfee0 ? 1600 : 800 ] : [ data.getUint8( 7 ), 200 ];
				const depth = most ? Math.min( 1, way / most ) : 0;
				const down = new Map( one.down );
				if ( depth ) down.set( data.getUint16( 2 ), depth );
				else down.delete( data.getUint16( 2 ) );
				return down;
			}
		},
		{
			filters: [ { vendorId: 0x352d, usagePage: 0xff00 } ], fits: uses( 0xff00 ),

			// It only answers questions, with three reports that hold a part of the keys each
			ask( device ) {
				const question = new Uint8Array( 63 );
				question.set( [ 0xb6, 0x03, 0x01 ] );
				return device.sendReport( 4, question );
			},
			read( data, id, one ) {
				if ( data.byteLength < 5 ) return null;
				const part = data.getUint8( 3 );
				if ( part === 0 || !one.parts ) one.parts = new Map();
				for ( let i = 4; i < data.byteLength; i++ ) {
					const usage = drunkDeer.get( part * 59 + i - 4 );
					if ( usage && data.getUint8( i ) ) one.parts.set( usage, Math.min( 1, data.getUint8( i ) / 40 ) );
				}
				return part === 2 ? one.parts : null;
			}
		},
		{
			filters: [ { vendorId: 0x372e, productId: 0x105b, usagePage: 0xff00 } ], fits: uses( 0xff00 ),

			// Answers with all keys that are down. The last byte of the question makes its sum right
			ask( device ) {
				const question = new Uint8Array( 63 );
				question.set( [ 0x97 ] );
				question[62] = 0x5f;
				return device.sendReport( 9, question );
			},
			read( data ) {
				if ( data.byteLength < 6 || data.getUint8( 0 ) !== 0x97 || data.getUint8( 1 ) !== 1 ) return null;
				const down = new Map(), end = Math.min( data.byteLength, 6 + data.getUint8( 5 ) );
				for ( let i = 6; i + 4 <= end; i += 4 ) {
					const usage = redragon.get( data.getUint16( i ) ), way = data.getUint16( i + 2 );
					if ( usage && way > 10 ) down.set( usage, Math.min( 1, way / 355 ) );
				}
				return down;
			}
		},
		{
			filters: [ ...keychrons.keys() ].map( productId => ( { vendorId: productId >> 8 === 6 ? 0x362d : 0x3434, productId, usagePage: 0xff60, usage: 0x61 } ) ),
			fits: uses( 0xff60 ), hasToSay: true,

			// First whether it can tell about all keys at once, which only the firmware made for that does. Then it answers with four reports,
			// one after the other, for a quarter of the keys each
			ask( device, one ) {
				const question = new Uint8Array( 32 );
				question.set( [ 0xa9, one.isKnown ? 0x31 : 0x01 ] );
				one.part = 0;
				one.parts = new Map();
				return device.sendReport( 0, question );
			},
			read( data, id, one ) {
				if ( data.byteLength < 32 || data.getUint8( 0 ) !== 0xa9 ) return null;
				if ( !one.isKnown ) {
					if ( data.getUint8( 1 ) !== 1 ) return null;
					one.isKnown = true;
					if ( data.getUint8( 31 ) !== 0x45 ) one.problem = 'Its firmware only tells about one key at a time, and that is too slow for music. It needs one with full analog reports.';
					else next( one );
					all.changed();
					return null;
				}
				if ( data.getUint8( 1 ) !== 0x31 || !one.parts ) return null;
				const table = keychrons.get( one.device.productId );
				for ( let i = 0; i < 30; i++ ) {
					const usage = table.get( one.part * 30 + i ), way = data.getUint8( 2 + i );
					if ( usage && way >= 5 ) one.parts.set( usage, Math.min( 1, way / 235 ) );
				}
				return ++one.part === 4 ? one.parts : null;
			}
		}
	];
	const isFor = ( filter, device ) => device.vendorId === filter.vendorId && ( filter.productId ?? device.productId ) === device.productId;
	const familyOf = device => families.find( one => one.filters.some( filter => isFor( filter, device ) ) && one.fits( device ) );

	// ---------------------------------------------------------------- how fast a key goes down

	// All in shares of its whole way: how far it goes for a strike, over which piece at least its speed counts, how far up it has to come for
	// the next one, and from where a slow one is told too, after so many milliseconds
	const stroke = .25, piece = .12, lift = .07, least = .08, slowly = 45;

	// The whole way in so many milliseconds is the hardest and the softest there is
	const hardest = 6, softest = 160;
	const strengthOf = speed => Math.min( 127, Math.max( 1, Math.round( 127 * Math.log( softest * speed ) / Math.log( softest / hardest ) ) ) );

	const newKey = () => ( { at: [], depth: [], low: 0, high: 0, leftAt: 0, isReady: true, hasTold: false } );

	// The steepest piece of the last way down, which may begin with a finger that already rests on the key
	function speedOf( key ) {
		const last = key.at.length - 1;
		let most = 0;
		for ( let to = last; to > 0 && key.at[last] - key.at[to] < 60; to-- )
			for ( let from = to - 1; from >= 0; from-- ) {
				const way = key.depth[to] - key.depth[from];
				if ( way < piece ) continue;
				most = Math.max( most, way / Math.max( .3, key.at[to] - key.at[from] ) );
				break;
			}
		return most || ( key.depth[last] - key.low ) / Math.max( 1, key.at[last] - key.leftAt );
	}

	// Comes back with the strength when that makes it a strike, or 0
	function move( key, depth, time, every ) {
		const count = key.at.length, before = count ? key.depth[count - 1] : 0;
		if ( depth === before && count > 1 && key.depth[count - 2] === before ) {
			key.at[count - 1] = time;
			if ( key.isReady && depth <= key.low + .02 ) key.leftAt = time;
			return 0;
		}

		// Many keyboards say nothing while a key stays where it is, so it only began to move a moment ago
		if ( !count || time - key.at[count - 1] > every * 2.5 ) {
			key.at.push( time - every );
			key.depth.push( before );
			if ( before <= key.low + .02 ) key.leftAt = time - every;
		}
		key.at.push( time );
		key.depth.push( depth );
		while ( key.at.length > 60 ) {
			key.at.shift();
			key.depth.shift();
		}

		if ( !key.isReady ) {
			key.high = Math.max( key.high, depth );
			if ( depth > key.high - lift && depth > .03 ) return 0;
			Object.assign( key, { isReady: true, hasTold: false, low: depth, leftAt: time, at: [ time ], depth: [ depth ] } );
			return 0;
		}

		if ( depth <= key.low + .02 ) {
			key.low = Math.min( key.low, depth );
			key.leftAt = time;
			return 0;
		}
		const way = depth - key.low;
		if ( way >= stroke ) {
			key.isReady = false;
			key.high = depth;
			return strengthOf( speedOf( key ) );
		}
		if ( key.hasTold || way < least || time - key.leftAt < slowly ) return 0;
		key.hasTold = true;
		return strengthOf( speedOf( key ) );
	}

	// ---------------------------------------------------------------- the keyboards

	const silent = new Set( JSON.parse( localStorage.getItem( 'piano-silent-keys' ) ?? '[]' ) );
	const open = new Map(), winners = new Map();
	let isWanted = false, latest = [];
	const all = { struck: () => {}, heard: () => {}, changed: () => {}, get isWanted() { return isWanted; }, set isWanted( value ) { want( value ); } };
	const kindOf = device => `${ device.vendorId } ${ device.productId }`;
	const isOn = device => !silent.has( device.productName );

	function take( one, event ) {
		const { device, family } = one, time = event.timeStamp;

		// Some have two ways of telling the same. The one that speaks first is the one that counts
		if ( ( winners.get( kindOf( device ) ) ?? device ) !== device ) return;
		const down = family.read( event.data, event.reportId, one );
		if ( !down ) return;
		winners.set( kindOf( device ), device );
		if ( time > one.at ) one.every = Math.min( 10, Math.max( .5, Math.min( one.every * 1.02, time - one.at ) ) );
		one.at = time;
		for ( const [ usage, key ] of one.keys ) if ( !down.has( usage ) ) hear( one, usage, key, 0, time );
		for ( const [ usage, depth ] of down ) {
			if ( !names.has( usage ) ) continue;
			if ( !one.keys.has( usage ) ) one.keys.set( usage, newKey() );
			hear( one, usage, one.keys.get( usage ), depth, time );
		}
		one.down = down;
		if ( family.ask ) next( one );
	}

	// The game asks for strikes when the first key gets there, which is a moment after its strike
	function want( value ) {
		if ( value && !isWanted ) for ( const [ usage, strength, time ] of latest ) if ( performance.now() - time < 250 ) all.struck( usage, strength, time );
		isWanted = value;
		latest = [];
	}

	function hear( one, usage, key, depth, time ) {
		const strength = move( key, depth, time, one.every );
		if ( !strength || !isOn( one.device ) ) return;
		if ( !document.hasFocus() ) {
			if ( isWanted ) all.struck( usage, strength, time );
			else latest = [ ...latest.filter( one => time - one[2] < 250 ), [ usage, strength, time ] ];
		}
		if ( !key.isReady ) all.heard( names.get( usage ), strength );
	}

	// Keeps asking while it matters: when the piano listens, or someone looks at this page
	async function next( one ) {
		one.askedAt = performance.now();
		if ( one.isKnown && !all.isWanted && document.hidden || one.problem || !isOn( one.device ) ) return;
		try { await one.family.ask( one.device, one ); }
		catch { /* it was unplugged, or is asked again soon */ }
	}
	setInterval( () => {
		for ( const one of open.values() ) if ( one.family.ask && performance.now() - one.askedAt > 200 ) next( one );
	}, 250 );

	async function listen( device ) {
		const family = familyOf( device );
		if ( !family || open.has( device ) ) return;
		const one = { device, family, keys: new Map(), down: new Map(), at: 0, every: 4, askedAt: 0, isBusy: false, isKnown: !family.hasToSay, problem: '' };
		open.set( device, one );
		device.oninputreport = event => take( one, event );
		try { if ( !device.opened ) await device.open(); }
		catch { one.isBusy = true; }
		if ( family.ask ) next( one );
	}

	function drop( device ) {
		device.oninputreport = null;
		open.delete( device );
		if ( winners.get( kindOf( device ) ) === device ) winners.delete( kindOf( device ) );
	}

	async function look() {
		for ( const device of await navigator.hid.getDevices() ) await listen( device );
		all.changed();
	}

	const canAsk = 'hid' in navigator;
	if ( canAsk ) {
		navigator.hid.addEventListener( 'connect', look );
		navigator.hid.addEventListener( 'disconnect', event => {
			drop( event.device );
			all.changed();
		} );
	}

	return Object.assign( all, {
		canAsk,

		// The ones the player chose before
		async start() { if ( canAsk ) await look(); },

		// The browser shows the keyboards that fit, and the player picks one
		async ask() {
			const found = await navigator.hid.requestDevice( { filters: families.flatMap( one => one.filters ) } );
			for ( const device of found ) {
				silent.delete( device.productName );
				await listen( device );
			}
			localStorage.setItem( 'piano-silent-keys', JSON.stringify( [ ...silent ] ) );
			all.changed();
			return found.length === 0 || found.some( device => open.has( device ) );
		},
		list() {
			const ones = [ ...open.values() ], seen = new Set();
			return ones.filter( ( { device } ) => !seen.has( device.productName ) && seen.add( device.productName ) ).map( ( { device, family, isKnown, problem } ) => ( {
				name: device.productName || 'Analog keyboard', isOn: isOn( device ), about: problem || family.about || '', isUsable: isKnown && !problem,
				isBusy: ones.filter( one => one.device.productName === device.productName ).every( one => one.isBusy )
			} ) );
		},
		names: () => all.list().filter( one => one.isOn && !one.isBusy && one.isUsable ).map( one => one.name ).join( ', ' ).slice( 0, 80 ),
		set( name, isOn ) {
			if ( isOn ) silent.delete( name );
			else silent.add( name );
			localStorage.setItem( 'piano-silent-keys', JSON.stringify( [ ...silent ] ) );
			all.changed();
		},

		// For trying it out
		test: { move, newKey, strengthOf }
	} );
} )();
