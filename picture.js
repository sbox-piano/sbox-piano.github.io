// Shows one picture of a sheet inside the game, for those that are too tall for the game itself. The piano opens this page with
// ?picture=<its address> and writes how to show it behind the #: view.<width in percent>. The page answers there with #shown or #failed.
{
	const address = new URLSearchParams( location.search ).get( 'picture' ) ?? '';
	const isFromTrello = /^https:\/\/trello\.com\/1\/cards\/[0-9a-f]{24}\/attachments\/[0-9a-f]{24}\/download\/[^?#]+$/.test( address );
	const picture = new Image();

	document.body.style.cssText = 'margin: 0; padding: 0; background: #fff; min-height: 0';
	picture.style.cssText = 'display: block; width: 100%; height: auto; margin: 0 auto';
	picture.draggable = false;

	function follow() {
		const said = /^#view\.(\d{2,3})$/.exec( location.hash );
		if ( !said ) return;
		const page = document.scrollingElement, before = Math.max( 1, page.scrollHeight ), at = page.scrollTop / before;
		picture.style.width = Math.min( 400, Math.max( 25, said[1] ) ) + '%';
		if ( page.scrollHeight !== before ) page.scrollTop = at * page.scrollHeight;
	}

	picture.onload = () => { follow(); location.replace( '#shown' ); };
	picture.onerror = () => location.replace( '#failed' );
	addEventListener( 'hashchange', follow );
	document.body.append( picture );
	if ( isFromTrello ) picture.src = address;
	else picture.onerror();
}
