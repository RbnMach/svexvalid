export type InspectorEvent = {
	id: number;
	time: string;
	kind: 'info' | 'success' | 'warn' | 'error';
	text: string;
};

export type CodeTab = {
	id: string;
	label: string;
	filename: string;
	code: string;
};

export type IconName =
	| 'form'
	| 'sliders'
	| 'shield'
	| 'layers'
	| 'upload'
	| 'trash'
	| 'check'
	| 'alert'
	| 'x'
	| 'refresh'
	| 'sun'
	| 'moon'
	| 'database'
	| 'play'
	| 'file'
	| 'image'
	| 'edit'
	| 'menu'
	| 'copy'
	| 'code'
	| 'clock'
	| 'book'
	| 'folder'
	| 'pause'
	| 'arrow-right'
	| 'chevron-left'
	| 'chevron-right'
	| 'terminal'
	| 'cloud';
