// Shows one picture of a sheet inside the game, for those that are too tall for the game itself, and reads the transposes off it.
// The piano opens this page with ?picture=<its address>, and when it wants the transposes too, with #from.<where that address leads>:
// Trello shows its pictures everywhere, but only lets other sites look into them there. Then the two talk behind the #. The piano writes
// view.<width in percent>.<1 when it needs no transposes>. The page answers with shown, failed, or read.<the lines with transposes>.
// With ?picture=own it's a file from the player's own PC, which the piano hands over behind the # too: when the page says ready, it writes
// data.<piece, from 1>.<1 for the last>.<base64>, and the next one after got.<piece>. What is behind the # never goes to any server.
{
	const address = new URLSearchParams( location.search ).get( 'picture' ) ?? '';
	const isFromTrello = /^https:\/\/trello\.com\/1\/cards\/[0-9a-f]{24}\/attachments\/[0-9a-f]{24}\/download\/[^?#]+$/.test( address );
	const from = location.hash.startsWith( '#from.' ) ? decodeURIComponent( location.hash.slice( 6 ) ) : '';
	const picture = new Image();
	const isOwn = address === 'own', given = [];
	let canRead = isOwn || isFromTrello && from.startsWith( 'https://files.trello.com/' ), isTold = !canRead, lines = null;

	document.body.style.cssText = 'margin: 0; padding: 0; background: #fff; min-height: 0';
	picture.style.cssText = 'display: block; width: 100%; height: auto; margin: 0 auto';
	picture.draggable = false;

	function take() {
		const said = isOwn && /^#data\.(\d+)\.([01])\.([\w-]+)$/.exec( location.hash );
		if ( !said || +said[1] !== given.length + 1 ) return;
		const text = atob( said[3].replaceAll( '-', '+' ).replaceAll( '_', '/' ) ), bytes = new Uint8Array( text.length );
		for ( let i = 0; i < text.length; i++ ) bytes[i] = text.charCodeAt( i );
		given.push( bytes );
		if ( said[2] === '0' ) location.replace( '#got.' + given.length );
		else picture.src = URL.createObjectURL( new Blob( given ) );
	}

	function follow() {
		const said = /^#view\.(\d{2,3})(?:\.([01]))?$/.exec( location.hash );
		if ( !said ) return;
		const page = document.scrollingElement, before = Math.max( 1, page.scrollHeight ), at = page.scrollTop / before;
		picture.style.width = Math.min( 400, Math.max( 25, said[1] ) ) + '%';
		if ( page.scrollHeight !== before ) page.scrollTop = at * page.scrollHeight;
		if ( said[2] === '1' ) isTold = true;
		tell();
	}

	// Again after everything the piano writes, until it says that it has them, as it only looks a few times a second
	function tell() {
		if ( isTold || lines === null ) return;
		const bytes = new TextEncoder().encode( lines.replaceAll( ' Transpose  by: ', '\t' ).replaceAll( ' Transpose ', '\v' ) );
		let text = '';
		for ( const byte of bytes ) text += String.fromCharCode( byte );
		location.replace( '#read.' + btoa( text ).replaceAll( '+', '-' ).replaceAll( '/', '_' ).replaceAll( '=', '' ) );
	}

	// In pieces, so that the page can still be scrolled meanwhile
	async function read() {
		const { Widest, ReadRows, ReadAbove, ReadBelow, readPixels } = PianoReader, own = picture.naturalWidth, scale = Math.min( 1, Widest / own );
		const wide = Math.round( own * scale ), high = Math.floor( picture.naturalHeight * scale ), pieces = Math.max( 1, Math.ceil( ( high - ReadBelow ) / ReadRows ) );
		const canvas = document.createElement( 'canvas' ), brush = canvas.getContext( '2d', { willReadFrequently: true } );
		let text = '';
		for ( let i = 0; i < pieces && !isTold; i++ ) {
			const top = Math.max( 0, i * ReadRows - ReadAbove ), bottom = Math.min( high, ( i + 1 ) * ReadRows + ReadBelow ), first = i === 0 ? 0 : ReadAbove;
			canvas.width = wide;
			canvas.height = bottom - top;
			brush.drawImage( picture, 0, top / scale, own, ( bottom - top ) / scale, 0, 0, wide, bottom - top );
			const pixels = brush.getImageData( 0, 0, wide, bottom - top ).data;
			text += readPixels( pixels, wide, bottom - top, first, i === pieces - 1 ? bottom - top : first + ReadRows, i === 0 );
			await new Promise( done => setTimeout( done ) );
		}
		return text;
	}

	picture.onload = async () => {
		follow();
		location.replace( '#shown' );
		if ( !canRead ) return;
		lines = await read().catch( () => '' );
		tell();
	};

	picture.onerror = () => {
		if ( isOwn || !canRead ) return location.replace( '#failed' );

		// It can still be shown then
		canRead = false;
		picture.removeAttribute( 'crossorigin' );
		picture.src = address;
	};

	addEventListener( 'hashchange', () => { take(); follow(); } );
	document.body.append( picture );
	if ( isOwn ) location.replace( '#ready' );
	else if ( canRead ) {
		picture.crossOrigin = 'anonymous';
		picture.src = from;
	} else if ( isFromTrello ) picture.src = address;
	else picture.onerror();
}
