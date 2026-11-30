// A query arrives as text, so it is decoded by typia's query decoder, which turns `?limit=5` into the
// number the type names. Only a named type is rewritten: `Record<string, string>` and other generics
// stay the raw query, as Fastify parsed it.
export const autoValidateQuery = () => ({
    name: 'readable:auto-validate-query',
    enforce: 'pre' as const,
    transform(code: string, id: string){
        if(!/src\/modules\/[^/?]+\/controllers\/[^/?]+\.ts(\?.*)?$/.test(id)) return null;
        if(!code.includes('@Query()')) return null;

        const out = code.replace(
            /@Query\(\)(\s+)(\w+):(\s*)([A-Z]\w*)(?=\s*[,)])/g,
            '@Query(typia.http.createValidateQuery<$4>())$1$2:$3$4'
        );
        if(out === code) return null;
        return {
            code: /^import typia\b/m.test(out) ? out : `${out}\nimport typia from 'typia';\n`,
            map: null
        };
    }
});
