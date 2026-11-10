import importlib.util
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
spec = importlib.util.spec_from_file_location('validator', Path(__file__).parents[1] / 'openapi-validate-paths.py')
validator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(validator)
class ControllerPathScannerTest(unittest.TestCase):
    def test_controller_ownership_and_non_route_headers(self):
        with TemporaryDirectory() as root:
            Path(root, 'example.controller.ts').write_text("""
@Controller('professionals/me')
class Owner {
 @Get() @Header('Cache-Control', 'no-store') me() {}
 @Post('media/:slot') upload(@Headers('if-match') revision: string) {}
}
@Controller('professionals')
class Directory {
 @Get() list() {}
 @Get(':id') detail() {}
 @Head('probe') head() {}
}
""")
            self.assertEqual(validator.scan_controllers(root), {'/professionals/me': {'get'}, '/professionals/me/media/{param}': {'post'}, '/professionals': {'get'}, '/professionals/{param}': {'get'}, '/professionals/probe': {'head'}})
if __name__ == '__main__': unittest.main()
