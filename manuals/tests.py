from datetime import timedelta
import io
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch
from urllib.parse import urlencode
import zipfile

from django.contrib import admin
from django.contrib.auth import get_user_model
from django.db import connection
from django.test import TestCase, override_settings
from django.test.utils import CaptureQueriesContext
from django.urls import reverse
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.exceptions import ValidationError
from django.utils import timezone
from PIL import Image

from .forms import CommonManualCategoryForm, ManualPackageForm
from .services import (
    extract_ipc_chapter_titles,
    index_manual_package_files,
    save_package_revision_info,
)
from .models import (
    Aircraft,
    ManualChapter,
    ManualFile,
    ManualFilePDFPage,
    ManualPackage,
    ManualPackageFile,
    ManualPDFPage,
    CommonManualCategory,
    CommonManualFile,
    CommonManualPDFPage,
    OtherManualCategory,
    OtherManualFile,
    OtherManualPDFPage,
    OtherManualFolder,
    ReindexJob,
    ManualType,
    PortalHomeSettings,
    validate_home_media_video_size,
)


class OtherManualAdminRegistrationTests(TestCase):
    def test_other_manual_models_are_registered_in_admin(self):
        for model in (
            OtherManualCategory,
            OtherManualFolder,
            OtherManualFile,
            OtherManualPDFPage,
        ):
            with self.subTest(model=model.__name__):
                self.assertTrue(admin.site.is_registered(model))


@override_settings(STORAGES={
    "default": {"BACKEND": "django.core.files.storage.InMemoryStorage"},
    "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
})
class PortalHomeMediaTests(TestCase):
    BASE_ADMIN_FIELDS = {
        "media_slides-TOTAL_FORMS": "0", "media_slides-INITIAL_FORMS": "0",
        "media_slide_interval": "5",
    }

    @staticmethod
    def image_upload(name):
        image = io.BytesIO()
        Image.new("RGB", (2, 2)).save(image, format="PNG")
        return SimpleUploadedFile(name, image.getvalue(), "image/png")

    @classmethod
    def setUpTestData(cls):
        users = get_user_model().objects
        cls.reader = users.create_user(username="media-reader")
        cls.admin = users.create_superuser(username="media-admin", password="test-password")

    def test_admin_uses_the_new_name_and_only_shows_media_fields(self):
        media = PortalHomeSettings.objects.create(
            hero_image="portal_home/legacy-hero.jpg",
            primary_tools_image="portal_home/legacy-tools.jpg",
            legacy_media_title="기존 제목",
            legacy_media_description="기존 설명",
        )
        self.client.force_login(self.admin)
        index = self.client.get(reverse("admin:index"))
        self.assertContains(index, "Portal Home Media")

        url = reverse("admin:manuals_portalhomesettings_change", args=[media.pk])
        response = self.client.get(url)
        fields = response.context["adminform"].form.fields
        self.assertIn("media_image", fields)
        self.assertIn("media_video", fields)
        self.assertIn("media_image_name", fields)
        self.assertIn("media_video_name", fields)
        self.assertIn("media_slide_interval", fields)
        self.assertNotIn("hero_image", fields)
        self.assertNotIn("primary_tools_image", fields)
        self.assertNotIn("legacy_media_title", fields)
        self.assertNotIn("legacy_media_description", fields)

        save = self.client.post(url, {
            **self.BASE_ADMIN_FIELDS,
            "media_video_layout": "landscape",
            "_save": "Save",
        })
        self.assertEqual(save.status_code, 302)
        media.refresh_from_db()
        self.assertEqual(media.legacy_media_title, "기존 제목")
        self.assertEqual(media.legacy_media_description, "기존 설명")
        self.assertEqual(media.hero_image.name, "portal_home/legacy-hero.jpg")
        self.assertEqual(media.primary_tools_image.name, "portal_home/legacy-tools.jpg")

    def test_admin_can_upload_an_image_without_a_title_or_description(self):
        self.client.force_login(self.admin)
        response = self.client.post(reverse("admin:manuals_portalhomesettings_add"), {
            **self.BASE_ADMIN_FIELDS,
            "media_image": self.image_upload("media.png"),
            "media_video_layout": "portrait",
            "media_enabled": "on",
            "_save": "Save",
        })
        self.assertEqual(response.status_code, 302)
        media = PortalHomeSettings.objects.get()
        self.assertEqual(media.media_video_layout, PortalHomeSettings.MediaVideoLayout.PORTRAIT)
        self.assertTrue(media.media_image.storage.exists(media.media_image.name))

        self.client.force_login(self.reader)
        response = self.client.get(reverse("home"))
        self.assertContains(response, "home-dashboard--with-media")
        self.assertContains(response, 'class="home-media-content home-media-image"')
        self.assertContains(response, 'data-home-media-preview aria-haspopup="dialog"')
        self.assertContains(response, "data-home-media-preview-dialog")
        self.assertContains(response, 'data-home-media-preview-close autofocus')
        self.assertNotContains(response, 'method="dialog"')
        self.assertNotContains(response, 'data-home-media-preview-step=')
        self.assertNotContains(response, "data-home-media-carousel")
        self.assertNotContains(response, "home-media-arrow")
        self.assertNotContains(response, "home-media-video--portrait")
        self.assertContains(response, media.media_image.url)
        self.assertContains(response, 'data-home-media-title-kind>Image</h2>')
        self.assertContains(response, 'data-home-media-title-name hidden')
        html = response.content.decode()
        self.assertLess(html.index('id="home-dashboard-title"'), html.index('class="home-hero-clocks"'))
        self.assertLess(html.index('class="home-hero-clocks"'), html.index('class="home-media"'))
        self.assertLess(html.index('class="home-media"'), html.index('class="home-primary-column"'))

    def test_admin_multi_upload_promotes_first_image_and_renders_ordered_slides(self):
        self.client.force_login(self.admin)
        response = self.client.post(reverse("admin:manuals_portalhomesettings_add"), {
            **self.BASE_ADMIN_FIELDS,
            "media_slide_interval": "8",
            "media_image_name": "대표 사진",
            "media_video_layout": "landscape",
            "media_enabled": "on",
            "add_media_images": [self.image_upload(name) for name in ("first.png", "second.png", "third.png")],
            "_save": "Save",
        })
        self.assertEqual(response.status_code, 302)
        media = PortalHomeSettings.objects.get()
        self.assertEqual(media.media_slide_interval, 8)
        self.assertTrue(media.media_image.name.endswith("first.png"))
        second, third = media.media_slides.all()
        self.assertTrue(second.image.name.endswith("second.png"))
        self.assertTrue(third.image.name.endswith("third.png"))
        third.position = 0
        third.name = "세 번째 사진"
        third.save(update_fields=["position", "name"])

        self.client.force_login(self.reader)
        response = self.client.get(reverse("home"))
        self.assertContains(response, "data-home-media-carousel")
        self.assertContains(response, 'data-home-media-interval="8"')
        self.assertContains(response, 'data-home-media-title-name>대표 사진</p>')
        self.assertContains(response, 'data-home-media-kind="Image" data-home-media-name="세 번째 사진"')
        self.assertContains(response, 'data-home-media-preview aria-haspopup="dialog"', count=3)
        self.assertContains(response, 'data-home-media-preview-step="-1"')
        self.assertContains(response, 'data-home-media-preview-step="1"')
        self.assertContains(response, "data-home-media-preview-position")
        self.assertContains(response, 'data-bs-slide="prev" aria-label="이전 슬라이드"')
        self.assertContains(response, 'data-bs-slide="next" aria-label="다음 슬라이드"')
        self.assertNotContains(response, "data-home-media-toggle")
        self.assertNotContains(response, "data-home-media-position")
        html = response.content.decode()
        self.assertLess(html.index('class="home-media-preview-image"'), html.index("data-home-media-preview-close"))
        self.assertLess(html.index(media.media_image.url), html.index(third.image.url))
        self.assertLess(html.index(third.image.url), html.index(second.image.url))

    def test_video_autoplays_muted_and_loops_only_without_image_slides(self):
        media = PortalHomeSettings.objects.create(
            media_video="portal_home/media/intro.mp4",
            media_video_name="작업 소개 영상",
            media_image="portal_home/media/poster.webp",
            media_enabled=True,
        )
        self.client.force_login(self.reader)
        response = self.client.get(reverse("home"))
        self.assertContains(response, 'controls autoplay muted playsinline loop preload="metadata"')
        self.assertContains(response, 'data-home-media-title-kind>Video</h2>')
        self.assertContains(response, 'data-home-media-title-name>작업 소개 영상</p>')
        self.assertContains(response, f'poster="{media.media_image.url}"')
        self.assertContains(response, f'src="{media.media_video.url}" type="video/mp4"')
        self.assertNotContains(response, "home-media-image")
        self.assertNotContains(response, "data-home-media-preview-dialog")
        self.assertNotContains(response, "home-media-video--portrait")

        media.media_video_layout = PortalHomeSettings.MediaVideoLayout.PORTRAIT
        media.save(update_fields=["media_video_layout"])
        slide = media.media_slides.create(image="portal_home/media/slides/notes.png")
        response = self.client.get(reverse("home"))
        self.assertContains(response, 'controls autoplay muted playsinline preload="metadata"')
        self.assertNotContains(response, 'playsinline loop')
        self.assertContains(response, "home-media-video--portrait")
        self.assertContains(response, f'poster="{media.media_image.url}"')
        self.assertContains(response, slide.image.url)
        self.assertContains(response, 'data-home-media-interval="5"')

    def test_video_upload_limit_includes_100_mb(self):
        limit = 100 * 1024 * 1024
        validate_home_media_video_size(SimpleNamespace(size=limit))
        with self.assertRaisesMessage(ValidationError, "100MB 이하"):
            validate_home_media_video_size(SimpleNamespace(size=limit + 1))

    def test_slide_interval_is_between_three_seconds_and_one_minute(self):
        field = PortalHomeSettings._meta.get_field("media_slide_interval")
        self.assertEqual(field.get_default(), 5)
        for seconds in (3, 60):
            field.run_validators(seconds)
        for seconds in (2, 61):
            with self.assertRaises(ValidationError):
                field.run_validators(seconds)

    def test_disabled_media_is_not_rendered(self):
        PortalHomeSettings.objects.create(
            media_enabled=False, media_image="portal_home/media/draft.png"
        )
        self.client.force_login(self.reader)
        response = self.client.get(reverse("home"))
        self.assertNotContains(response, "home-dashboard--with-media")
        self.assertNotContains(response, "draft.png")

    def test_empty_media_settings_hide_the_card(self):
        self.client.force_login(self.admin)
        response = self.client.post(reverse("admin:manuals_portalhomesettings_add"), {
            **self.BASE_ADMIN_FIELDS,
            "media_video_layout": "landscape",
            "media_enabled": "on", "_save": "Save",
        })
        self.assertEqual(response.status_code, 302)
        self.assertTrue(PortalHomeSettings.objects.exists())
        self.client.force_login(self.reader)
        self.assertNotContains(self.client.get(reverse("home")), "home-dashboard--with-media")

    def test_slides_remain_visible_without_a_cover_or_video(self):
        media = PortalHomeSettings.objects.create(
            legacy_media_title="이전 안내 제목", legacy_media_description="이전 안내 본문",
        )
        slide = media.media_slides.create(image="portal_home/media/slides/one.png")
        self.client.force_login(self.reader)
        response = self.client.get(reverse("home"))
        self.assertContains(response, slide.image.url)
        self.assertContains(response, 'class="carousel-item active"', count=1)
        self.assertNotContains(response, "data-home-media-carousel")
        self.assertNotContains(response, "이전 안내 제목")
        self.assertNotContains(response, "이전 안내 본문")


class ManualPackageFileTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(
            username="package-file-user",
            password="test-password",
            is_staff=True,
        )
        self.client.force_login(self.user)
        self.aircraft = Aircraft.objects.create(maker="BOEING", name="B737")
        self.package = ManualPackage.objects.create(
            aircraft=self.aircraft,
            manual_type="AMM",
        )

    def test_indexes_original_zip_files_and_keeps_folder_paths(self):
        with TemporaryDirectory(dir=Path.cwd() / "tmp") as temp_dir:
            root = Path(temp_dir)
            nested = root / "ATA 21" / "Forms"
            nested.mkdir(parents=True)
            (root / "index.html").write_text("index", encoding="utf-8")
            (nested / "procedure.pdf").write_bytes(b"pdf")
            (nested / "inspection.xlsx").write_bytes(b"xlsx")
            (nested / "notes.docx").write_bytes(b"docx")

            def fake_convert(input_path, output_dir):
                output_path = Path(output_dir) / (Path(input_path).stem + ".pdf")
                output_path.parent.mkdir(parents=True, exist_ok=True)
                output_path.write_bytes(b"preview")
                return str(output_path)

            with patch(
                "manuals.services.convert_office_to_pdf",
                side_effect=fake_convert,
            ):
                count = index_manual_package_files(self.package, str(root))

            self.assertEqual(count, 4)
            self.assertEqual(
                set(
                    self.package.package_files.values_list(
                        "relative_path",
                        flat=True,
                    )
                ),
                {
                    "index.html",
                    "ATA 21/Forms/procedure.pdf",
                    "ATA 21/Forms/inspection.xlsx",
                    "ATA 21/Forms/notes.docx",
                },
            )
            office_file = self.package.package_files.get(
                file_name="inspection.xlsx"
            )
            self.assertEqual(office_file.folder_path, "ATA 21/Forms")
            self.assertTrue(office_file.preview_pdf_relative_path)

    def test_office_conversion_failure_keeps_original_file(self):
        with TemporaryDirectory(dir=Path.cwd() / "tmp") as temp_dir:
            root = Path(temp_dir)
            (root / "inspection.xlsx").write_bytes(b"xlsx")

            with patch(
                "manuals.services.convert_office_to_pdf",
                side_effect=RuntimeError("LibreOffice unavailable"),
            ):
                index_manual_package_files(self.package, str(root))

            package_file = self.package.package_files.get()
            self.assertEqual(package_file.relative_path, "inspection.xlsx")
            self.assertEqual(package_file.preview_pdf_relative_path, "")
            self.assertFalse(package_file.can_preview)

    def test_download_and_preview_serve_registered_original(self):
        with TemporaryDirectory(dir=Path.cwd() / "tmp") as temp_dir:
            root = Path(temp_dir)
            pdf_path = root / "ATA 21" / "procedure.pdf"
            pdf_path.parent.mkdir(parents=True)
            pdf_path.write_bytes(b"test-pdf")
            self.package.extracted_path = str(root)
            self.package.save(update_fields=["extracted_path"])
            package_file = ManualPackageFile.objects.create(
                package=self.package,
                relative_path="ATA 21/procedure.pdf",
                folder_path="ATA 21",
                file_name="procedure.pdf",
                extension=".pdf",
                file_size=8,
            )

            download_response = self.client.get(
                reverse("manual_package_file_download", args=[package_file.pk])
            )
            preview_response = self.client.get(
                reverse("manual_package_file_preview", args=[package_file.pk])
            )

            self.assertEqual(download_response.status_code, 200)
            self.assertIn(
                "attachment",
                download_response.headers["Content-Disposition"],
            )
            self.assertEqual(b"".join(download_response.streaming_content), b"test-pdf")
            download_response.close()
            self.assertEqual(preview_response.status_code, 200)
            self.assertEqual(preview_response.headers["Content-Type"], "application/pdf")
            b"".join(preview_response.streaming_content)
            preview_response.close()

    def test_file_endpoint_rejects_path_outside_extracted_directory(self):
        with TemporaryDirectory(dir=Path.cwd() / "tmp") as temp_dir:
            root = Path(temp_dir)
            self.package.extracted_path = str(root)
            self.package.save(update_fields=["extracted_path"])
            package_file = ManualPackageFile.objects.create(
                package=self.package,
                relative_path="../outside.pdf",
                file_name="outside.pdf",
                extension=".pdf",
            )

            response = self.client.get(
                reverse("manual_package_file_download", args=[package_file.pk])
            )

            self.assertEqual(response.status_code, 404)

    def test_chapter_workspace_does_not_list_package_files(self):
        ManualPackageFile.objects.create(
            package=self.package,
            relative_path="ATA 21/Forms/inspection.xlsx",
            folder_path="ATA 21/Forms",
            file_name="inspection.xlsx",
            extension=".xlsx",
        )

        response = self.client.get(
            reverse("manual_chapter_list", args=[self.package.pk])
        )

        self.assertNotContains(response, "Package files")
        self.assertNotContains(response, 'class="manual-package-files"')
        self.assertNotContains(response, "inspection.xlsx")
        self.assertContains(response, 'id="app-sidebar"')
        self.assertContains(response, "data-mobile-viewer-nav")

    def test_package_upload_form_supports_folder_selection(self):
        response = self.client.get(reverse("manual_package_create"))

        self.assertContains(response, "폴더 선택")
        self.assertContains(response, "개별 파일 선택")
        self.assertContains(response, "webkitdirectory")
        self.assertContains(response, "data-manual-folder-input")
        self.assertContains(response, "data-manual-files-input")
        self.assertContains(response, "manual_folder_upload.js")

    def test_sidebar_manual_tree_lists_aircraft_and_available_manual(self):
        ManualPackageFile.objects.create(
            package=self.package,
            relative_path="ATA 21/one.pdf",
            folder_path="ATA 21",
            file_name="one.pdf",
            extension=".pdf",
        )
        ManualPackageFile.objects.create(
            package=self.package,
            relative_path="ATA 21/two.pdf",
            folder_path="ATA 21",
            file_name="two.pdf",
            extension=".pdf",
        )
        response = self.client.get(reverse("manual_home"))

        self.assertContains(response, "manual_library.css?v=20261217-viewport")
        self.assertContains(response, 'class="sidebar-tree-root"')
        self.assertContains(response, "B737")
        self.assertContains(response, "AMM")
        self.assertContains(response, 'title="2 registered item(s)">2</small>')
        self.assertContains(
            response,
            reverse("manual_package_open", args=[self.package.pk]),
        )

    def test_manual_library_shows_available_manual_counts(self):
        Aircraft.objects.create(maker="AIRBUS", name="A320")
        self.package.zip_file = "manual_packages/b737-amm.zip"
        self.package.save(update_fields=["zip_file"])
        ManualFile.objects.create(
            aircraft=self.aircraft, manual_type="MEL", file="manuals/b737-mel.pdf"
        )

        response = self.client.get(reverse("manual_home"))

        self.assertContains(response, '<span class="aircraft-type-pill">2개</span>', html=True)
        self.assertContains(response, '<span class="aircraft-type-pill airbus-pill">0개</span>', html=True)
        self.assertNotContains(response, 'class="badge bg-danger manual-badge"')

    def test_portal_home_groups_aircraft_variants_without_mixing_manuals(self):
        short_variant = Aircraft.objects.create(maker="BOEING", name="B777-200ER")
        long_variant = Aircraft.objects.create(maker="BOEING", name="B777-300ER")
        ManualPackage.objects.create(aircraft=short_variant, manual_type="FIM")
        ManualPackage.objects.create(aircraft=long_variant, manual_type="AMM")

        response = self.client.get(reverse("home"))

        self.assertContains(response, "data-aircraft-family-select", count=2)
        self.assertContains(response, '<option value="" selected>선택</option>', count=2)
        self.assertContains(
            response, f'<option value="{self.aircraft.pk}">B737</option>'
        )
        self.assertContains(response, f'data-aircraft-variant="{self.aircraft.pk}"')
        self.assertContains(
            response, f'<option value="{short_variant.pk}">B777-200ER</option>'
        )
        self.assertContains(
            response, f'<option value="{long_variant.pk}">B777-300ER</option>'
        )
        families = response.context["dashboard_aircraft_families"]
        self.assertEqual(len(families), 2)
        b777 = next(family for family in families if family["name"] == "B777")
        variant_manuals = {
            variant["name"]: {manual["label"] for manual in variant["manuals"]}
            for variant in b777["variants"]
        }
        self.assertIn("FIM", variant_manuals["B777-200ER"])
        self.assertNotIn("FIM", variant_manuals["B777-300ER"])
        self.assertIn("AMM", variant_manuals["B777-300ER"])

    def test_portal_home_groups_aircraft_by_family_prefix(self):
        variant_names = {
            "B747": {"B747-400", "b747-8i/8f"},
            "B777": {"B777-200ER", "B777-300ER"},
            "B737": {"B737-800", "B737 MAX 8"},
        }
        for variants in variant_names.values():
            for name in variants:
                Aircraft.objects.create(maker="BOEING", name=name)
        Aircraft.objects.create(maker="BOEING", name="B7470-TEST")
        variant_names["B737"].add(self.aircraft.name)

        response = self.client.get(reverse("home"))

        self.assertContains(response, "data-aircraft-family-select", count=4)
        self.assertContains(response, "<strong>B7470-TEST</strong> 기종")
        groups = {
            family["name"]: {variant["name"] for variant in family["variants"]}
            for family in response.context["dashboard_aircraft_families"]
        }
        self.assertEqual(groups, {**variant_names, None: {"B7470-TEST"}})

    def test_portal_home_dashboard_uses_real_manual_data(self):
        response = self.client.get(reverse("home"))

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "Maintenance Overview")
        self.assertContains(response, "Aircraft Manuals")
        self.assertNotContains(response, "Recent Updates")
        self.assertNotContains(response, 'class="home-media"')
        self.assertNotContains(response, "home-dashboard--with-media")
        self.assertContains(response, "portal_home.css?v=20261217-viewport")
        self.assertContains(response, 'name="theme-color" content="#0f172a"')
        self.assertContains(response, "base.css?v=20261217-viewport")
        self.assertContains(response, 'data-home-date="utc"', count=1)
        self.assertContains(response, 'data-home-date="kst"', count=1)
        self.assertContains(response, "<span>Daily workspace</span>", html=True)
        self.assertContains(response, 'class="home-section-action">Manual Library</a>')
        self.assertContains(response, "manual_search_select.css?v=20261217-viewport")
        self.assertContains(response, 'id="home-search-aircraft-sheet"')
        self.assertContains(response, 'aria-controls="manual_search-manual-type"')
        self.assertContains(response, 'class="search-query-row"')
        self.assertContains(response, "B737")
        self.assertContains(response, "AMM")
        self.assertContains(response, "Aircraft Maintenance Workspace")
        self.assertContains(response, "home-manual-amm")
        self.assertContains(response, 'class="home-section-search"')
        self.assertContains(response, '<h2 id="home-manual-search-title">Manual Search</h2>')
        self.assertContains(response, 'id="home-search-aircraft" name="aircraft"')
        self.assertContains(response, 'id="home-manual-search" name="q"')
        self.assertContains(response, '<label for="home-manual-search">')
        self.assertContains(response, 'id="manual_search-manual-type"')
        self.assertContains(response, "data-search-manual")
        self.assertContains(
            response, f'type="checkbox" name="manual_type" value="{self.aircraft.pk}:AMM"'
        )
        self.assertContains(response, 'class="home-aircraft-list"')
        self.assertContains(response, 'class="home-aircraft-row"')
        self.assertContains(response, '<div class="home-aircraft-identity">')
        self.assertNotContains(response, "home-hero-visual-label")
        self.assertContains(response, 'name="q"')
        self.assertContains(
            response,
            reverse("manual_package_open", args=[self.package.pk]),
        )
        self.assertNotIn("image_url", response.context["dashboard_aircrafts"][0])
        rendered_html = response.content.decode()
        self.assertLess(
            rendered_html.index('id="manual_search-manual-type"'),
            rendered_html.index('id="home-manual-search"'),
        )
        self.assertNotRegex(
            rendered_html,
            r'<a\b[^>]*class="home-aircraft-identity"',
        )
        self.assertLess(
            rendered_html.index('class="home-section-search"'),
            rendered_html.index('class="home-aircraft-section"'),
        )

    def test_portal_home_does_not_render_legacy_home_images(self):
        self.aircraft.image = "aircraft_images/b737.jpg"
        self.aircraft.save(update_fields=["image"])
        settings = PortalHomeSettings.objects.create(
            hero_image="portal_home/maintenance-hero.jpg",
            primary_tools_image="portal_home/primary-tools.jpg",
        )

        response = self.client.get(reverse("home"))

        self.assertEqual(response.status_code, 200)
        self.assertNotContains(response, settings.hero_image.url)
        self.assertNotContains(response, settings.primary_tools_image.url)
        self.assertNotContains(response, self.aircraft.image.url)
        self.assertNotContains(response, "home-aircraft-media")

    def test_sidebar_expands_and_marks_current_package_from_home_flow(self):
        response = self.client.get(
            reverse("manual_package_open", args=[self.package.pk]),
            follow=True,
        )

        self.assertEqual(response.status_code, 200)
        self.assertContains(
            response,
            'class="sidebar-tree-link active" data-sidebar-manual="AMM" aria-current="page"',
        )
        self.assertContains(response, 'class="sidebar-tree-group" open')
        self.assertContains(response, 'class="sidebar-tree-aircraft" open')

        overview_aircraft = Aircraft.objects.create(maker="AIRBUS", name="A320")
        aircraft_response = self.client.get(
            reverse("aircraft_manual_detail", args=[overview_aircraft.pk])
        )
        self.assertContains(
            aircraft_response,
            'class="sidebar-tree-link sidebar-tree-overview active" aria-current="page"',
        )


class ManualTypeAdminTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_superuser(
            username="manual-type-admin",
            password="test-password",
            email="manual-type-admin@example.com",
        )
        self.client.force_login(self.user)
        self.manual_type = ManualType.objects.create(
            code="ADMIN_TEST",
            name="Admin Test",
            upload_mode=ManualType.UPLOAD_PDF,
        )

    def test_manual_type_can_be_deleted_from_admin(self):
        delete_url = reverse(
            "admin:manuals_manualtype_delete",
            args=[self.manual_type.pk],
        )
        confirmation = self.client.get(delete_url)

        self.assertEqual(confirmation.status_code, 200)
        self.assertContains(confirmation, "Are you sure")

        response = self.client.post(delete_url, {"post": "yes"})

        self.assertEqual(response.status_code, 302)
        self.assertFalse(
            ManualType.objects.filter(pk=self.manual_type.pk).exists()
        )


class ManualLibraryMetadataVisibilityTests(TestCase):
    def test_only_admins_see_common_and_other_format_and_status(self):
        user = get_user_model().objects.create_user(username="library-reader")
        self.client.force_login(user)
        aircraft = Aircraft.objects.create(maker="BOEING", name="B777")
        common = CommonManualCategory.objects.create(name="Common guidance", code="GUIDANCE")
        common_file = CommonManualFile.objects.create(
            category=common, title="Common checklist", file="common/checklist.pdf",
        )
        CommonManualPDFPage.objects.create(common_file=common_file, page_number=1, text="Checklist")
        other = OtherManualCategory.objects.get(aircraft=aircraft, manual_type="OTHER")
        other_file = OtherManualFile.objects.create(
            category=other, title="Other supplement", file="other/supplement.pdf",
        )
        library_url = reverse("manual_home")
        common_url = reverse("common_manual_category_detail", args=[common.pk])
        other_url = reverse("other_manual_category_detail", args=[other.pk])

        for is_admin in (False, True):
            with self.subTest(is_admin=is_admin):
                user.is_superuser = is_admin
                user.save(update_fields=["is_superuser"])
                check = self.assertContains if is_admin else self.assertNotContains
                library = self.client.get(library_url)
                check(library, '<span class="aircraft-type-pill">PDF</span>', html=True)
                check(library, '<span class="aircraft-type-pill">OTHER</span>', html=True)
                self.assertContains(library, f'href="{common_url}"')
                self.assertContains(library, f'href="{other_url}"')
                common_detail = self.client.get(common_url)
                check(common_detail, "검색 가능")
                self.assertContains(common_detail, '<h1 id="aircraft-documents-title">Common guidance</h1>', html=True)
                other_detail = self.client.get(other_url)
                check(other_detail, "미인덱싱")
                self.assertContains(other_detail, '<h1 id="aircraft-documents-title">Other Manuals</h1>', html=True)
                for response, detail_url, name, file in (
                    (common_detail, common_url, "common_manual_file_pdf_viewer", common_file),
                    (other_detail, other_url, "other_manual_file_pdf_viewer", other_file),
                ):
                    self.assertContains(response, "aircraft-doc-table")
                    self.assertContains(response, f'aria-label="Open {file.title}"')
                    viewer_url = reverse(name, args=[file.pk]) + "?" + urlencode({"back": detail_url})
                    self.assertContains(response, f'href="{viewer_url}"')
                    self.assertContains(response, f'href="{file.file.url}" download')
                    self.assertContains(response, "Download")
                    self.assertNotContains(response, "<span>Open</span>")
                    check(response, '<span role="columnheader">형식</span>')
                    check(response, '<span role="columnheader">상태</span>')

        for name, file in (
            ("common_manual_file_pdf_viewer", common_file),
            ("other_manual_file_pdf_viewer", other_file),
        ):
            with self.subTest(viewer=name):
                viewer = self.client.get(reverse(name, args=[file.pk]))
                self.assertContains(viewer, "manual_pdf_viewer.css?v=20261217-viewport")
                self.assertContains(viewer, "data-mobile-viewer-search-toggle")
                self.assertContains(viewer, 'id="mobile-page-current"')


class OtherManualFolderUploadTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(
            username="other-folder-user",
            password="test-password",
            is_staff=True,
            is_superuser=True,
        )
        self.client.force_login(self.user)
        self.aircraft = Aircraft.objects.create(maker="BOEING", name="B777")
        self.category, _ = OtherManualCategory.objects.get_or_create(
            aircraft=self.aircraft,
            manual_type="OTHER",
            defaults={
                "name": "OTHER",
                "code": "OTHER",
            },
        )

    def test_existing_and_new_aircraft_have_other_manual_categories(self):
        other_aircraft = Aircraft.objects.create(maker="AIRBUS", name="A320")

        self.assertTrue(
            OtherManualCategory.objects.filter(
                aircraft=other_aircraft,
                manual_type="OTHER",
            ).exists()
        )

        response = self.client.get(reverse("manual_home"))
        self.assertContains(response, "Other Manuals")
        self.assertContains(response, "A320")
        self.assertContains(response, "Open OTHER Folder")

        detail_response = self.client.get(
            reverse("aircraft_manual_detail", args=[other_aircraft.pk])
        )
        manual_types = [
            item["type"] for item in detail_response.context["manual_items"]
        ]
        self.assertNotIn("OTHER", manual_types)

    def test_sidebar_other_manual_lists_overview_and_registered_folders(self):
        OtherManualFolder.objects.create(
            category=self.category,
            path="Engineering",
        )
        OtherManualFolder.objects.create(
            category=self.category,
            path="Engineering/Forms",
        )
        OtherManualFile.objects.create(
            category=self.category,
            title="Inspection Form",
            folder_path="Engineering/Forms",
            file=SimpleUploadedFile(
                "inspection.pdf",
                b"%PDF-1.4\n%%EOF",
                content_type="application/pdf",
            ),
        )
        OtherManualFile.objects.create(
            category=self.category,
            title="Root Reference Document With Long File Name",
            folder_path="",
            file=SimpleUploadedFile(
                "root-reference.pdf",
                b"%PDF-1.4\n%%EOF",
                content_type="application/pdf",
            ),
        )

        response = self.client.get(reverse("manual_home"))

        self.assertContains(response, "<span>Other</span>")
        self.assertContains(response, 'class="sidebar-tree-manual-type"')
        self.assertContains(response, "Overview")
        self.assertContains(response, "Engineering")
        self.assertContains(response, "Root Reference Document With Long File Name")
        self.assertContains(
            response,
            'title="Root Reference Document With Long File Name"',
        )
        self.assertContains(response, 'class="sidebar-tree-folder"')
        self.assertContains(response, "sidebar-tree-folder-summary")
        self.assertContains(response, "Forms")
        self.assertContains(response, "Inspection Form")
        self.assertContains(
            response,
            "sidebar-tree-link sidebar-tree-open-folder sidebar-tree-overview",
        )
        self.assertContains(response, "sidebar-tree-file-link")
        self.assertContains(response, 'title="1 file(s)">1</small>')
        self.assertContains(response, 'title="1 file">1</small>')

        folder_response = self.client.get(
            reverse("other_manual_folder_browse", args=[self.category.pk]),
            {"path": "Engineering/Forms"},
        )
        self.assertContains(
            folder_response,
            "sidebar-tree-folder-summary active",
        )
        self.assertContains(folder_response, 'class="sidebar-tree-folder" open')

    def test_deleting_other_category_redirects_to_manual_library(self):
        response = self.client.post(
            reverse("other_manual_category_delete", args=[self.category.pk])
        )

        self.assertRedirects(response, reverse("manual_home"))
        self.assertFalse(
            OtherManualCategory.objects.filter(pk=self.category.pk).exists()
        )

    def test_create_empty_nested_folders(self):
        create_url = reverse("other_manual_folder_create")
        root_response = self.client.post(
            f"{create_url}?category={self.category.pk}",
            {
                "category": self.category.pk,
                "folder_name": "Documents",
                "parent_path": "",
            },
        )
        self.assertEqual(root_response.status_code, 302)
        self.assertTrue(
            OtherManualFolder.objects.filter(
                category=self.category,
                path="Documents",
            ).exists()
        )

        child_response = self.client.post(
            f"{create_url}?category={self.category.pk}&path=Documents",
            {
                "category": self.category.pk,
                "folder_name": "Forms",
                "parent_path": "Documents",
            },
        )
        self.assertEqual(child_response.status_code, 302)
        self.assertTrue(
            OtherManualFolder.objects.filter(
                category=self.category,
                path="Documents/Forms",
            ).exists()
        )

        browse_response = self.client.get(
            reverse(
                "other_manual_folder_browse",
                args=[self.category.pk],
            ),
            {"path": "Documents/Forms"},
        )
        self.assertEqual(browse_response.status_code, 200)
        self.assertContains(browse_response, "등록된 파일이 없습니다.")

    def test_root_uses_common_title_and_opened_folder_uses_folder_title(self):
        self.category.name = "Uploaded Package Title"
        self.category.save(update_fields=["name"])
        spreadsheet = OtherManualFile.objects.create(
            category=self.category,
            title="Inspection worksheet",
            file="other/inspection.xlsx",
            folder_path="Engineering/Forms",
        )
        OtherManualFolder.objects.create(
            category=self.category,
            path="Engineering",
        )
        OtherManualFolder.objects.create(
            category=self.category,
            path="Engineering/Forms",
        )

        root_response = self.client.get(
            reverse("other_manual_category_detail", args=[self.category.pk])
        )

        self.assertEqual(root_response.status_code, 200)
        self.assertEqual(root_response.context["page_title"], "Other Manuals")
        self.assertContains(root_response, 'aria-label="Open Engineering Folder"')
        self.assertContains(root_response, "aircraft-doc-table")

        folder_response = self.client.get(
            reverse("other_manual_folder_browse", args=[self.category.pk]),
            {"path": "Engineering"},
        )

        self.assertEqual(folder_response.status_code, 200)
        self.assertEqual(folder_response.context["page_title"], "Engineering")
        self.assertContains(folder_response, 'aria-label="Open Forms Folder"')
        self.assertContains(folder_response, "상위 폴더")
        self.assertContains(
            folder_response,
            '<h2 class="page-title mb-2">Engineering</h2>',
            html=True,
        )

        nested_response = self.client.get(
            reverse("other_manual_folder_browse", args=[self.category.pk]),
            {"path": "Engineering/Forms"},
        )

        self.assertEqual(nested_response.status_code, 200)
        self.assertEqual(nested_response.context["page_title"], "Forms")
        self.assertContains(
            nested_response,
            f'<a class="aircraft-doc-open" href="{spreadsheet.file.url}" target="_blank" rel="noopener" '
            'aria-label="Open Inspection worksheet"><i class="bi bi-chevron-right" aria-hidden="true"></i></a>',
            html=True,
        )
        parent_url = reverse("other_manual_folder_browse", args=[self.category.pk]) + "?path=Engineering"
        self.assertContains(nested_response, f'class="aircraft-doc-parent" href="{parent_url}"')
        self.assertContains(
            nested_response,
            '<h2 class="page-title mb-2">Forms</h2>',
            html=True,
        )
        self.assertContains(
            nested_response,
            "<title>Forms | Manual Portal</title>",
            html=True,
        )

        new_tab_response = self.client.get(
            reverse("other_manual_folder_browse", args=[self.category.pk]),
            {"path": "Engineering/Forms", "new_tab": "1"},
        )

        self.assertContains(
            new_tab_response,
            '<div class="app-navbar-ending d-none" aria-label="Page navigation">',
        )

    def test_upload_file_directly_into_nested_folder(self):
        folder = OtherManualFolder.objects.create(
            category=self.category,
            path="Documents/Forms",
        )

        with TemporaryDirectory(dir=Path.cwd() / "tmp") as media_root:
            with override_settings(MEDIA_ROOT=media_root, REINDEX_INLINE=False):
                response = self.client.post(
                    reverse("other_manual_file_create")
                    + f"?category={self.category.pk}&path={folder.path}",
                    {
                        "category": self.category.pk,
                        "folder_path": folder.path,
                        "title": "Checklist",
                        "file": SimpleUploadedFile(
                            "checklist.pdf",
                            b"%PDF-1.4 test",
                            content_type="application/pdf",
                        ),
                        "description": "",
                        "revision_no": "",
                        "revision_date_text": "",
                    },
                )

        self.assertEqual(response.status_code, 302)
        uploaded_file = self.category.files.get(title="Checklist")
        self.assertEqual(uploaded_file.folder_path, "Documents/Forms")
        self.assertEqual(
            uploaded_file.relative_path,
            "Documents/Forms/checklist.pdf",
        )

        browse_response = self.client.get(
            reverse(
                "other_manual_folder_browse",
                args=[self.category.pk],
            ),
            {"path": "Documents/Forms"},
        )
        self.assertContains(browse_response, "Checklist")

    def test_other_pdf_viewer_title_uses_containing_folder_name(self):
        other_file = self.category.files.create(
            title="Checklist",
            folder_path="Engineering/Forms",
            relative_path="Engineering/Forms/checklist.pdf",
            file="manuals/other/checklist.pdf",
        )

        response = self.client.get(
            reverse("other_manual_file_pdf_viewer", args=[other_file.pk])
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.context["viewer_title"], "Forms")
        self.assertContains(
            response,
            '<h4 class="viewer-title mb-1">Forms</h4>',
            html=True,
        )

    def test_other_folder_form_offers_folder_selection(self):
        response = self.client.get(
            reverse("other_manual_folder_upload")
            + f"?category={self.category.pk}"
        )

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "Upload OTHER Manuals")
        self.assertContains(response, "개별 파일 선택")
        self.assertContains(response, "webkitdirectory")
        self.assertContains(response, "data-manual-folder-input")
        self.assertContains(response, "data-manual-files-input")

    def test_upload_preserves_nested_other_folder_paths(self):
        archive = io.BytesIO()

        with zipfile.ZipFile(archive, "w") as zip_file:
            zip_file.writestr("Maintenance/Forms/checklist.docx", b"word")
            zip_file.writestr("Maintenance/Data/limits.xlsx", b"excel")
            zip_file.writestr("Maintenance/readme.txt", b"skip")

        archive.seek(0)

        with TemporaryDirectory(dir=Path.cwd() / "tmp") as media_root:
            with override_settings(MEDIA_ROOT=media_root, REINDEX_INLINE=False):
                response = self.client.post(
                    reverse("other_manual_folder_upload")
                    + f"?category={self.category.pk}",
                    {
                        "category": self.category.pk,
                        "folder_package": SimpleUploadedFile(
                            "Maintenance.zip",
                            archive.getvalue(),
                            content_type="application/zip",
                        ),
                        "revision_no": "R1",
                    },
                )

                self.assertEqual(response.status_code, 302)
                self.assertEqual(self.category.files.count(), 2)
                checklist = self.category.files.get(title="checklist")
                limits = self.category.files.get(title="limits")
                self.assertEqual(
                    checklist.relative_path,
                    "Maintenance/Forms/checklist.docx",
                )
                self.assertEqual(checklist.folder_path, "Maintenance/Forms")
                self.assertEqual(limits.folder_path, "Maintenance/Data")
                self.assertEqual(checklist.revision_no, "R1")
                self.assertEqual(
                    ReindexJob.objects.filter(
                        target_type=ReindexJob.TARGET_OTHER_FILE
                    ).count(),
                    2,
                )

                detail_response = self.client.get(
                    reverse(
                        "other_manual_category_detail",
                        args=[self.category.pk],
                    )
                )
                self.assertContains(detail_response, "Maintenance")
                self.assertContains(detail_response, "aircraft-doc-tag--folder")
                self.assertContains(detail_response, "Open")

                maintenance_response = self.client.get(
                    reverse(
                        "other_manual_folder_browse",
                        args=[self.category.pk],
                    ),
                    {"path": "Maintenance"},
                )
                self.assertContains(maintenance_response, "Forms")
                self.assertContains(maintenance_response, "Data")

                forms_response = self.client.get(
                    reverse(
                        "other_manual_folder_browse",
                        args=[self.category.pk],
                    ),
                    {"path": "Maintenance/Forms"},
                )
                self.assertContains(forms_response, "checklist")
                self.assertContains(forms_response, "Download")

                data_response = self.client.get(
                    reverse(
                        "other_manual_folder_browse",
                        args=[self.category.pk],
                    ),
                    {"path": "Maintenance/Data"},
                )
                self.assertContains(data_response, "limits")

    def test_folder_browser_rejects_parent_path(self):
        response = self.client.get(
            reverse("other_manual_folder_browse", args=[self.category.pk]),
            {"path": "../outside"},
        )

        self.assertEqual(response.status_code, 404)


class IPCIndexNavigationTests(TestCase):
    def test_extracts_original_boeing_chapter_headings(self):
        html = """
        <ul>
            <li class="tocHead">CHAPTER 11 - PLACARDS AND MARKINGS
                <ul><li><a href="11-00.pdf">SECTION 11-00</a></li></ul>
            </li>
            <li class="tocHead">CHAPTER 21 - AIR CONDITIONING
                <ul><li><a href="21-fm.pdf">FRONT MATTER</a></li></ul>
            </li>
        </ul>
        """

        with TemporaryDirectory() as temp_dir:
            index_path = Path(temp_dir) / "index.html"
            index_path.write_text(html, encoding="utf-8")
            chapter_titles = extract_ipc_chapter_titles(str(index_path))

        self.assertEqual(
            chapter_titles["11"],
            "CHAPTER 11 - PLACARDS AND MARKINGS",
        )
        self.assertEqual(
            chapter_titles["21"],
            "CHAPTER 21 - AIR CONDITIONING",
        )


class AircraftManualAccessTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(
            username="tester",
            password="testpass123",
        )

    def test_airbus_aircraft_detail_page_is_accessible(self):
        aircraft = Aircraft.objects.create(name="A320", maker="AIRBUS")

        self.client.login(username="tester", password="testpass123")

        response = self.client.get(
            reverse("aircraft_manual_detail", kwargs={"pk": aircraft.pk})
        )

        self.assertEqual(response.status_code, 200)

    def test_aircraft_detail_hides_manual_types_without_uploaded_files(self):
        aircraft = Aircraft.objects.create(name="B787", maker="BOEING")
        self.client.login(username="tester", password="testpass123")

        response = self.client.get(
            reverse("aircraft_manual_detail", kwargs={"pk": aircraft.pk})
        )

        manual_types = [item["type"] for item in response.context["manual_items"]]
        self.assertNotIn("WDM", manual_types)
        self.assertNotIn("SSM", manual_types)
        self.assertNotIn("CDL", manual_types)
        self.assertContains(response, "등록된 매뉴얼이 없습니다.")

    def test_aircraft_detail_shows_pdf_manual_after_upload(self):
        aircraft = Aircraft.objects.create(name="B737", maker="BOEING")
        ManualFile.objects.create(
            aircraft=aircraft,
            manual_type="CDL",
            file=SimpleUploadedFile(
                "b737-cdl.pdf",
                b"%PDF-1.4\n%%EOF",
                content_type="application/pdf",
            ),
        )
        self.client.login(username="tester", password="testpass123")

        response = self.client.get(
            reverse("aircraft_manual_detail", kwargs={"pk": aircraft.pk})
        )

        manual_types = [item["type"] for item in response.context["manual_items"]]
        self.assertIn("CDL", manual_types)
        self.assertNotIn("WDM", manual_types)
        self.assertNotContains(response, "등록된 매뉴얼이 없습니다.")

    def test_aircraft_document_list_shows_formats_status_and_preserves_permissions(self):
        aircraft = Aircraft.objects.create(name="B777", maker="BOEING")
        package = ManualPackage.objects.create(
            aircraft=aircraft, manual_type="AMM",
            zip_file="manual_packages/b777.zip", revision_no="05",
            revision_date_text="2026-12-10",
        )
        ReindexJob.objects.create(
            target_type=ReindexJob.TARGET_MANUAL_PACKAGE, target_id=package.pk,
            status=ReindexJob.STATUS_QUEUED,
        )
        manual = ManualFile.objects.create(
            aircraft=aircraft, manual_type="MEL", file="manuals/b777-mel.pdf",
        )
        ManualFilePDFPage.objects.create(manual_file=manual, page_number=1, text="MEL")
        folder = OtherManualCategory.objects.get(aircraft=aircraft, manual_type="OTHER")
        OtherManualFile.objects.create(
            category=folder, title="Supplement", file="manuals/supplement.txt",
        )
        url = reverse("aircraft_manual_detail", args=[aircraft.pk])
        self.client.force_login(self.user)
        response = self.client.get(url)
        self.assertContains(response, 'class="aircraft-doc-table"')
        self.assertContains(response, 'class="aircraft-documents-emblem"')
        self.assertContains(response, 'aria-label="Open AMM"')
        self.assertNotContains(response, '<span>Open</span>')
        self.assertContains(response, "2026-12-10")
        self.assertNotContains(response, '<span role="columnheader">형식</span>')
        self.assertNotContains(response, '<span role="columnheader">상태</span>')
        self.assertNotContains(response, 'class="aircraft-doc-format"')
        self.assertNotContains(response, "검색 준비 중")
        self.assertNotContains(response, "검색 가능")
        self.assertNotContains(response, "1개 파일")
        self.assertContains(response, reverse("manual_package_open", args=[package.pk]))
        self.assertContains(response, reverse("manual_file_pdf_viewer", args=[manual.pk]))
        self.assertContains(response, reverse("other_manual_category_detail", args=[folder.pk]))
        self.assertContains(response, "Download")
        self.assertNotContains(response, reverse("manual_package_reindex", args=[package.pk]))
        self.assertNotContains(response, f'{reverse("manual_file_create")}?aircraft={aircraft.pk}')

        self.assertContains(response, 'class="aircraft-doc-grid aircraft-doc-row"', count=3)
        self.assertNotContains(response, 'class="aircraft-doc-filters"')
        self.assertContains(
            self.client.get(url, {"format": "pdf"}),
            'class="aircraft-doc-grid aircraft-doc-row"',
            count=3,
        )

        self.user.is_superuser = True
        self.user.save(update_fields=["is_superuser"])
        response = self.client.get(url)
        self.assertContains(response, '<span role="columnheader">형식</span>')
        self.assertContains(response, '<span role="columnheader">상태</span>')
        self.assertContains(response, 'class="aircraft-doc-format"', count=3)
        self.assertContains(response, "검색 준비 중")
        self.assertContains(response, "검색 가능")
        self.assertContains(response, "1개 파일")
        self.assertContains(response, f'{reverse("manual_file_create")}?aircraft={aircraft.pk}')
        self.assertContains(response, reverse("manual_package_reindex", args=[package.pk]))
        self.assertContains(response, reverse("manual_file_delete", args=[manual.pk]))
        self.assertContains(response, "csrfmiddlewaretoken")

    def test_wdm_and_ssm_are_valid_zip_package_types(self):
        aircraft = Aircraft.objects.create(name="B777", maker="BOEING")

        for manual_type in ("WDM", "SSM"):
            form = ManualPackageForm(
                data={
                    "aircraft": aircraft.pk,
                    "manual_type": manual_type,
                    "revision_no": "",
                    "revision_date_text": "",
                },
                files={
                    "zip_file": SimpleUploadedFile(
                        f"{manual_type.lower()}.zip",
                        b"zip-content",
                        content_type="application/zip",
                    )
                },
            )

            self.assertTrue(form.is_valid(), form.errors)

    def test_new_zip_manual_type_is_shown_only_after_upload(self):
        aircraft = Aircraft.objects.create(name="B767", maker="BOEING")
        ManualType.objects.create(
            code="SRM",
            name="SRM",
            upload_mode=ManualType.UPLOAD_ZIP,
            sort_order=55,
        )
        self.client.login(username="tester", password="testpass123")

        response = self.client.get(
            reverse("aircraft_manual_detail", kwargs={"pk": aircraft.pk})
        )

        manual_types = [item["type"] for item in response.context["manual_items"]]
        self.assertNotIn("SRM", manual_types)

        form = ManualPackageForm(instance=ManualPackage(aircraft=aircraft))
        self.assertIn("SRM", dict(form.fields["manual_type"].choices))

        ManualPackage.objects.create(
            aircraft=aircraft,
            manual_type="SRM",
            zip_file="manual_packages/b767-srm.zip",
        )
        response = self.client.get(
            reverse("aircraft_manual_detail", kwargs={"pk": aircraft.pk})
        )
        manual_types = [item["type"] for item in response.context["manual_items"]]
        self.assertIn("SRM", manual_types)


class ManualEditingTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_superuser(
            username="manual-editor",
            password="testpass123",
            email="editor@example.com",
        )
        self.aircraft = Aircraft.objects.create(name="B777", maker="BOEING")
        self.package = ManualPackage.objects.create(
            aircraft=self.aircraft,
            manual_type="WDM",
            zip_file="manual_packages/b777-wdm.zip",
            processed=True,
            revision_no="R1",
        )
        self.client.force_login(self.user)

    def test_package_metadata_can_be_edited_without_reupload(self):
        response = self.client.post(
            reverse("manual_package_update", kwargs={"pk": self.package.pk}),
            {
                "aircraft": self.aircraft.pk,
                "manual_type": "WDM",
                "revision_no": "R2",
                "revision_date_text": "27 OCT 2026",
            },
        )

        self.assertRedirects(
            response,
            reverse("aircraft_manual_detail", kwargs={"pk": self.aircraft.pk}),
        )
        self.package.refresh_from_db()
        self.assertEqual(self.package.revision_no, "R2")
        self.assertEqual(self.package.zip_file.name, "manual_packages/b777-wdm.zip")
        self.assertTrue(self.package.processed)
        self.assertFalse(
            ReindexJob.objects.filter(
                target_type=ReindexJob.TARGET_MANUAL_PACKAGE,
                target_id=self.package.pk,
            ).exists()
        )

    def test_package_card_links_to_edit_view(self):
        response = self.client.get(
            reverse("aircraft_manual_detail", kwargs={"pk": self.aircraft.pk})
        )

        self.assertContains(
            response,
            reverse("manual_package_update", kwargs={"pk": self.package.pk}),
        )

    def test_package_open_preserves_new_tab_mode_for_chapter_page(self):
        response = self.client.get(
            reverse("manual_package_open", kwargs={"pk": self.package.pk}),
            {"new_tab": "1"},
        )

        self.assertRedirects(
            response,
            reverse(
                "manual_chapter_list",
                kwargs={"package_pk": self.package.pk},
            )
            + "?new_tab=1",
        )

        chapter_response = self.client.get(response.url)
        self.assertContains(
            chapter_response,
            'class="manual-workspace"',
        )
        self.assertNotContains(chapter_response, 'class="app-navbar"')
        self.assertNotContains(chapter_response, "app-navbar-ending")


class AircraftManageTabTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(
            username="manager",
            password="testpass123",
            is_staff=True,
            is_superuser=True,
        )
        self.aircraft = Aircraft.objects.create(name="B787", maker="BOEING")
        self.category = CommonManualCategory.objects.create(
            name="Flight Deck",
            code="FLIGHT_DECK",
        )
        self.client.force_login(self.user)

    def test_aircraft_tab_is_the_default(self):
        response = self.client.get(reverse("aircraft_manage"))

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "list.css?v=20261217-viewport")
        self.assertEqual(response.context["active_tab"], "aircraft")
        self.assertContains(response, self.aircraft.name)
        page_content = response.content.decode().split(
            '<div class="app-sidebar-content">',
            1,
        )[-1]
        self.assertNotIn(self.category.name, page_content)
        self.assertContains(response, "Add Aircraft")
        self.assertNotContains(response, "Add Common Manual")

    def test_common_tab_shows_common_manual_categories(self):
        response = self.client.get(reverse("aircraft_manage"), {"tab": "common"})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.context["active_tab"], "common")
        self.assertContains(response, self.category.name)
        page_content = response.content.decode().split(
            '<div class="app-sidebar-content">',
            1,
        )[-1]
        self.assertNotIn(self.aircraft.name, page_content)
        self.assertContains(response, "Add Common Manual")
        self.assertContains(
            response,
            f"{reverse('aircraft_manage')}?tab=common",
        )

    def test_other_tab_shows_other_manual_categories(self):
        other_category, _ = OtherManualCategory.objects.get_or_create(
            aircraft=self.aircraft,
            manual_type="OTHER",
            defaults={"name": "OTHER"},
        )

        response = self.client.get(reverse("aircraft_manage"), {"tab": "other"})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.context["active_tab"], "other")
        self.assertContains(response, "Add Other Manual")
        self.assertContains(
            response,
            reverse("other_manual_category_detail", args=[other_category.pk]),
        )
        self.assertNotContains(response, "Add Common Manual")

    def test_unknown_tab_falls_back_to_aircraft(self):
        response = self.client.get(reverse("aircraft_manage"), {"tab": "unknown"})

        self.assertEqual(response.context["active_tab"], "aircraft")
        self.assertContains(response, self.aircraft.name)

    def test_common_category_create_returns_to_common_tab(self):
        response = self.client.post(
            reverse("common_manual_category_create"),
            {
                "name": "Cabin Operations",
                "description": "Shared cabin documents",
            },
        )

        self.assertRedirects(
            response,
            f"{reverse('aircraft_manage')}?tab=common",
            fetch_redirect_response=False,
        )


class CalculatorClockLayoutTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(
            username="calculator-user",
            password="testpass123",
        )
        self.client.force_login(self.user)

    def test_utc_clock_is_default_tab_and_korea_clock_is_alternate_tab(self):
        response = self.client.get(reverse("calculator"))

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'class="date-clock-tabs"')
        self.assertContains(response, 'id="utc-clock-tab"')
        self.assertContains(response, 'id="kst-clock-tab"')
        self.assertContains(
            response,
            'class="date-clock-card date-clock-card-utc tab-pane fade show active"',
        )
        self.assertContains(
            response,
            'class="date-clock-card date-clock-card-kst tab-pane fade"',
        )
        self.assertContains(response, 'id="utc-time"')
        self.assertContains(response, 'id="local-time"')
        self.assertContains(response, "date-clock-date-part", count=2)
        self.assertContains(response, "date-clock-time-part", count=2)
        self.assertContains(response, "KST")

    @override_settings(
        SITE_CREATED_DATE="Jun 2026",
        SITE_REVISION_NO="Rev 12",
        SITE_REVISION_DATE="2026-11-10",
    )
    def test_sidebar_appears_on_tools_and_portal_home(self):
        calculator_response = self.client.get(reverse("calculator"))
        home_response = self.client.get(reverse("home"))

        self.assertContains(calculator_response, 'id="app-sidebar"')
        self.assertContains(calculator_response, "sidebar_layout.css?v=20261217-viewport")
        self.assertContains(calculator_response, "Manual Library")
        self.assertContains(calculator_response, "Dispatch")
        self.assertContains(calculator_response, "app-navbar-shared-revision")
        self.assertContains(calculator_response, "Rev 12")
        self.assertContains(calculator_response, "2026-11-10")
        self.assertContains(calculator_response, "app-navbar-created")
        self.assertContains(calculator_response, "Jun 2026")
        self.assertContains(calculator_response, "app-navbar-session-user")
        self.assertContains(calculator_response, "calculator-user")
        self.assertContains(calculator_response, "app-navbar-session-logout")
        calculator_html = calculator_response.content.decode()
        self.assertContains(calculator_response, "typography.css?v=5")
        self.assertLess(
            calculator_html.index("typography.css?v=5"),
            calculator_html.index("base.css?v="),
        )
        self.assertLess(
            calculator_html.index('class="app-navbar-title'),
            calculator_html.index('class="app-navbar-shared-revision'),
        )
        self.assertLess(
            calculator_html.index('class="app-navbar-shared-revision'),
            calculator_html.index('class="app-navbar-ending'),
        )
        self.assertContains(home_response, 'id="app-sidebar"')
        self.assertContains(home_response, "sidebar_layout.css?v=20261217-viewport")
        self.assertContains(home_response, "app-navbar-shared-revision")
        self.assertContains(home_response, "app-navbar-session-user")
        self.assertContains(home_response, "app-navbar-session-logout")
        self.assertNotContains(home_response, "data-navbar-back")
        self.assertContains(
            home_response,
            'class="sidebar-nav-item active" title="Home"',
        )

    def test_calculator_notes_do_not_render_initial_formulas(self):
        response = self.client.get(reverse("calculator"))

        self.assertNotContains(response, "0:00 + 0:00 기준")
        self.assertNotContains(response, "0.000 g/cm3 기준")
        self.assertContains(response, "Base time과 Add time을 입력하세요")
        self.assertContains(response, "Density g/cm3 값을 입력하세요")
        self.assertContains(response, 'class="consumption-rate-unit"')

    def test_oil_consumption_has_one_block_time_expression_field(self):
        response = self.client.get(reverse("calculator"))

        self.assertContains(response, 'id="consumption-hours-input"', count=1)
        self.assertContains(response, 'placeholder="123 + 345"')
        self.assertContains(response, 'id="consumption-add-time-btn"')
        self.assertContains(response, 'id="consumption-total-time"')
        self.assertNotContains(response, 'id="consumption-hours-list"')

class ManualFilePDFEndpointTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(
            username="pdfuser",
            password="testpass123",
        )
        self.aircraft = Aircraft.objects.create(name="A320", maker="AIRBUS")

    def test_manual_file_pdf_endpoint_serves_pdf(self):
        manual = ManualFile.objects.create(
            aircraft=self.aircraft,
            manual_type="MEL",
            file=SimpleUploadedFile(
                "sample.pdf",
                b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF",
                content_type="application/pdf",
            ),
        )

        self.client.login(username="pdfuser", password="testpass123")

        response = self.client.get(reverse("manual_file_pdf", kwargs={"pk": manual.pk}))

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Content-Type"], "application/pdf")

    def test_manual_file_pdf_viewer_uses_manual_file_pdf_endpoint(self):
        manual = ManualFile.objects.create(
            aircraft=self.aircraft,
            manual_type="MEL",
            file=SimpleUploadedFile(
                "sample.pdf",
                b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF",
                content_type="application/pdf",
            ),
        )

        self.client.login(username="pdfuser", password="testpass123")

        response = self.client.get(
            reverse("manual_file_pdf_viewer", kwargs={"pk": manual.pk})
        )

        self.assertEqual(response.status_code, 200)
        self.assertContains(
            response,
            reverse("manual_file_pdf", kwargs={"pk": manual.pk}),
        )
        self.assertContains(response, 'id="app-sidebar"')
        self.assertContains(response, "A320")
        self.assertContains(response, "MEL")
        self.assertContains(response, "manual_pdf_viewer.css?v=")
        self.assertContains(response, 'data-mobile-viewer-pane="viewer"')
        self.assertContains(response, 'data-mobile-viewer-button="contents" aria-controls="outline-panel"')
        self.assertContains(response, 'data-mobile-viewer-button="viewer" aria-controls="pdf-viewer-panel"')
        self.assertContains(response, 'data-mobile-viewer-menu-toggle')
        self.assertContains(response, 'data-mobile-viewer-menu hidden')
        self.assertContains(response, "mobile_viewer_nav.css?v=20261217-viewport")
        self.assertContains(response, "manual_pdf_viewer.css?v=20261217-viewport")
        self.assertContains(response, 'id="viewer-loading" class="viewer-loading" role="status"')
        self.assertContains(response, "PDF를 불러오는 중…")
        self.assertContains(response, 'data-viewer-search-feedback role="status"')
        self.assertContains(response, 'class="viewer-search-entry"')
        self.assertContains(response, "data-viewer-search-matches", count=1)
        self.assertContains(response, 'data-mobile-viewer-search-toggle')
        self.assertContains(response, 'aria-controls="mobile-pdf-search-panel"')
        self.assertContains(response, 'id="viewer-search-input"', count=1)
        self.assertNotContains(response, "data-mobile-viewer-results")
        self.assertContains(response, 'id="mobile-prev-page"', count=1)
        self.assertContains(response, 'id="mobile-next-page"', count=1)
        self.assertContains(response, "mobile_viewer_nav.js?v=20261217-viewport")
        self.assertNotContains(response, "data-mobile-contents-root")
        self.assertContains(
            response, '<span class="viewer-manual-type">MEL</span>', count=2
        )
        self.assertNotContains(response, 'class="viewer-revision-no"')

        embedded_response = self.client.get(
            reverse("manual_file_pdf_viewer", kwargs={"pk": manual.pk}),
            {"embedded": "1"},
        )

        self.assertNotContains(embedded_response, 'id="app-sidebar"')

    def test_manual_file_pdf_viewer_shows_revision_in_both_titles(self):
        manual = ManualFile.objects.create(
            aircraft=self.aircraft,
            manual_type="MEL",
            file="manuals/sample.pdf",
            revision_no="12",
        )
        self.client.force_login(self.user)

        response = self.client.get(reverse("manual_file_pdf_viewer", args=[manual.pk]))

        self.assertContains(
            response, '<span class="viewer-revision-no">Rev 12</span>', count=2
        )


class ManualSearchContentPageTests(TestCase):
    def test_sidebar_manual_link_selects_aircraft_and_manual(self):
        response = self.client.get(reverse("manual_search"))
        url = reverse("manual_search")
        pk = self.aircraft.pk
        self.assertContains(
            response, f'{url}?aircraft={pk}&amp;manual_type={pk}%3AMEL#manual-search-query'
        )

        selected = self.client.get(url, {"aircraft": pk, "manual_type": f"{pk}:MEL"})
        self.assertEqual(selected.context["selected_aircraft"], str(pk))
        self.assertIn(f"{pk}:MEL", selected.context["selected_manual_type_values"])
        self.assertContains(selected, '<span class="search-desktop-scope"> · MEL</span>')
        self.assertContains(selected, f'type="checkbox" name="manual_type" value="{pk}:MEL"')
        self.assertContains(
            selected, f'class="sidebar-tree-link active" data-search-manual-link="{pk}:MEL"'
        )
        self.assertContains(
            selected, f'<input type="hidden" name="manual_type" value="{pk}:MEL">'
        )

    def test_search_page_has_no_inline_filter_panel(self):
        response = self.client.get(reverse("manual_search"))

        self.assertNotContains(response, 'id="manual-search-filter"')
        self.assertNotContains(response, "manual-filter-mobile-toggle")
        self.assertContains(response, 'id="manual-search-query" name="q"')

    def setUp(self):
        self.user = get_user_model().objects.create_user(
            username="searchuser",
            password="testpass123",
        )
        self.aircraft = Aircraft.objects.create(name="A350", maker="AIRBUS")
        self.manual = ManualFile.objects.create(
            aircraft=self.aircraft,
            manual_type="MEL",
            file="manuals/a350-mel.pdf",
        )
        ManualFilePDFPage.objects.create(
            manual_file=self.manual,
            page_number=116,
            text=(
                "MEL ENTRIES PRELIMINARY PAGES - TABLE OF CONTENTS "
                "NAV GNSS 1(2)(1+2) REJECTED BY IRs"
            ),
        )
        ManualFilePDFPage.objects.create(
            manual_file=self.manual,
            page_number=379,
            text=(
                "Dispatch Message: NAV GNSS 1(2)(1+2) REJECTED BY IRs "
                "CONDITION OF DISPATCH Refer to Item 34-50-06"
            ),
        )
        self.client.force_login(self.user)

    def test_manual_search_prefers_content_page_over_table_of_contents(self):
        response = self.client.get(
            reverse("manual_search"),
            {
                "aircraft": self.aircraft.pk,
                "q": "nav gnss * rejected by*",
            },
        )

        groups = response.context["result_groups"]

        self.assertEqual(len(groups), 1)
        self.assertEqual(groups[0]["match_count"], 1)
        self.assertEqual(groups[0]["first_page"].page_number, 379)
        self.assertEqual(response.context["result_match_count"], 1)
        self.assertContains(response, 'class="manual-search-workspace"')
        self.assertContains(response, 'class="manual-search-primary-aircraft"')
        self.assertContains(response, 'id="manual_search-manual-type"')
        self.assertContains(response, "data-search-manual")
        self.assertContains(response, 'class="manual-search-results"')
        self.assertContains(response, 'id="manual-search-guide"')
        self.assertContains(response, "매뉴얼 본문에서 검색어를 찾습니다.")
        self.assertContains(response, "manual_search.css?v=20261217-viewport")
        self.assertContains(response, "manual_search_select.css?v=20261217-viewport")
        self.assertContains(response, "manual_search.js?v=20261217-viewport")
        self.assertContains(response, 'id="manual-search-aircraft-sheet"')
        self.assertContains(response, '<dialog id="manual_search-manual-type"')

    def test_indexed_search_preserves_results_for_exact_wildcard_and_short_queries(self):
        cdl = ManualFile.objects.create(
            aircraft=self.aircraft, manual_type="CDL", file="manuals/a350-cdl.pdf"
        )
        ManualFilePDFPage.objects.bulk_create([
            ManualFilePDFPage(manual_file=cdl, page_number=2, text="NAV GNSS 1 REJECTED BY IRs"),
            ManualFilePDFPage(manual_file=cdl, page_number=3, text="NAV GNSS 2 ACTIVE"),
        ])
        index = f"{ManualFilePDFPage._meta.db_table}_search_fts"
        index_available = index in connection.introspection.table_names()

        for query in ("nav gnss", "nav gnss * rejected by*", "34-50-06", "IR"):
            with self.subTest(query=query):
                params = {"q": query}
                with override_settings(MANUAL_SEARCH_FTS_ENABLED=False):
                    baseline = self.client.get(reverse("manual_search"), params)
                with CaptureQueriesContext(connection) as captured:
                    indexed = self.client.get(reverse("manual_search"), params)

                with_fts = any(" MATCH " in sql["sql"] for sql in captured)
                self.assertEqual(with_fts, index_available and query != "IR")
                self.assertEqual(indexed.context["file_pages"], baseline.context["file_pages"])
                self.assertEqual(indexed.context["result_match_count"], baseline.context["result_match_count"])

    def test_search_with_aircraft_and_manual_filters_skips_global_fts(self):
        cdl = ManualFile.objects.create(
            aircraft=self.aircraft, manual_type="CDL", file="manuals/a350-cdl.pdf"
        )
        ManualFilePDFPage.objects.create(
            manual_file=cdl, page_number=42, text="NAV GNSS 1 REJECTED BY IRs"
        )
        params = {
            "aircraft": self.aircraft.pk,
            "manual_type": [f"{self.aircraft.pk}:MEL", f"{self.aircraft.pk}:CDL"],
            "q": "nav gnss * rejected by*",
        }
        with CaptureQueriesContext(connection) as captured:
            response = self.client.get(reverse("manual_search"), params)
        self.assertFalse(any("_search_fts" in sql["sql"] for sql in captured))
        self.assertEqual(
            {
                group["manual"]: group["first_page"].page_number
                for group in response.context["result_groups"]
            },
            {"MEL": 379, "CDL": 42},
        )

    def test_search_index_tracks_bulk_insert_update_and_delete(self):
        index = f"{ManualFilePDFPage._meta.db_table}_search_fts"
        if index not in connection.introspection.table_names():
            self.skipTest("SQLite trigram FTS5 is not available.")

        def indexed_ids(word):
            quoted_index = connection.ops.quote_name(index)
            with connection.cursor() as cursor:
                cursor.execute(f"SELECT rowid FROM {quoted_index} WHERE {quoted_index} MATCH %s", [word])
                return [row[0] for row in cursor.fetchall()]

        (page,) = ManualFilePDFPage.objects.bulk_create([
            ManualFilePDFPage(manual_file=self.manual, page_number=500, text="ORIGINALCODE")
        ])
        self.assertEqual(indexed_ids("ORIGINALCODE"), [page.pk])
        ManualFilePDFPage.objects.filter(pk=page.pk).update(text="REPLACEMENTCODE")
        self.assertEqual(indexed_ids("ORIGINALCODE"), [])
        self.assertEqual(indexed_ids("REPLACEMENTCODE"), [page.pk])
        self.manual.delete()
        self.assertEqual(indexed_ids("REPLACEMENTCODE"), [])

    def test_manual_search_accepts_multiple_manual_types(self):
        cdl = ManualFile.objects.create(
            aircraft=self.aircraft,
            manual_type="CDL",
            file="manuals/a350-cdl.pdf",
        )
        ManualFilePDFPage.objects.create(
            manual_file=cdl,
            page_number=42,
            text="NAV GNSS 1 REJECTED BY IR CDU MESSAGE",
        )

        response = self.client.get(
            reverse("manual_search"),
            {
                "aircraft": self.aircraft.pk,
                "manual_type": [f"{self.aircraft.pk}:MEL", f"{self.aircraft.pk}:CDL"],
                "q": "nav gnss * rejected by*",
            },
        )

        groups = response.context["result_groups"]

        self.assertEqual(
            {group["manual"] for group in groups},
            {"MEL", "CDL"},
        )
        self.assertEqual(response.context["selected_manual_types"], ["MEL", "CDL"])
        for code in ("MEL", "CDL"):
            value = f"{self.aircraft.pk}:{code}"
            self.assertContains(response, f'type="checkbox" name="manual_type" value="{value}"')
            self.assertContains(response, f'<input type="hidden" name="manual_type" value="{value}">')
            self.assertContains(response, f'class="sidebar-tree-link active" data-search-manual-link="{value}"')

    def test_all_aircraft_options_show_manual_counts_and_filter_by_aircraft(self):
        other_aircraft = Aircraft.objects.create(name="B737", maker="BOEING")
        manual_type, _ = ManualType.objects.get_or_create(
            code="MEL",
            defaults={
                "name": "MEL",
                "upload_mode": ManualType.UPLOAD_PDF,
            },
        )
        manual_type.aircraft.set([self.aircraft, other_aircraft])
        other_manual = ManualFile.objects.create(
            aircraft=other_aircraft,
            manual_type="MEL",
            file="manuals/b737-mel.pdf",
        )
        ManualFilePDFPage.objects.create(
            manual_file=other_manual,
            page_number=12,
            text="NAV GNSS 1 REJECTED BY IR CDU MESSAGE",
        )

        response = self.client.get(
            reverse("manual_search"),
            {
                "manual_type": f"AIRCRAFT:{self.aircraft.pk}",
                "q": "nav gnss * rejected by*",
            },
        )

        options = {
            option["value"]: option
            for option in response.context["manual_type_options"]
        }
        self.assertEqual(
            options[f"AIRCRAFT:{self.aircraft.pk}"]["type"],
            "AIRCRAFT",
        )
        self.assertIn("manuals", options[f"AIRCRAFT:{self.aircraft.pk}"]["label"])
        self.assertEqual(
            options[f"AIRCRAFT:{other_aircraft.pk}"]["type"],
            "AIRCRAFT",
        )
        group_options = {
            group["label"]: group["options"]
            for group in response.context["manual_type_groups"]
        }
        self.assertIn("AIRBUS - A350", group_options)
        self.assertIn("BOEING - B737", group_options)
        self.assertEqual(len(group_options["AIRBUS - A350"]), 1)
        self.assertIn("manuals", group_options["AIRBUS - A350"][0]["label"])
        self.assertEqual(
            {group["aircraft"] for group in response.context["result_groups"]},
            {"A350"},
        )

    def test_selecting_aircraft_shows_its_types_without_default_selection(self):
        other_aircraft = Aircraft.objects.create(name="B737", maker="BOEING")
        definitions = list(
            ManualType.objects.filter(is_active=True, is_searchable=True)
        )
        for definition in definitions:
            definition.aircraft.set([other_aircraft])

        for code in ("MEL", "CDL", "OTHER"):
            definition = ManualType.objects.get(code=code)
            definition.aircraft.set([self.aircraft])

        response = self.client.get(
            reverse("manual_search"),
            {"aircraft": self.aircraft.pk},
        )

        self.assertEqual(
            {
                option["type"]
                for option in response.context["manual_type_options"]
            },
            {"MEL", "CDL"},
        )
        self.assertNotIn(
            "Other",
            {group["label"] for group in response.context["manual_type_groups"]},
        )
        self.assertNotIn(
            "Common",
            {group["label"] for group in response.context["manual_type_groups"]},
        )
        self.assertEqual(response.context["selected_manual_type_values"], [])
        self.assertEqual(response.context["selected_manual_types"], [])

    def test_selected_aircraft_excludes_other_aircraft_and_common_results(self):
        other_aircraft = Aircraft.objects.create(name="B737", maker="BOEING")
        other_manual = ManualFile.objects.create(
            aircraft=other_aircraft,
            manual_type="MEL",
            file="manuals/b737-mel.pdf",
        )
        ManualFilePDFPage.objects.create(
            manual_file=other_manual,
            page_number=12,
            text="NAV GNSS 1 REJECTED BY IR CDU MESSAGE",
        )
        common_category = CommonManualCategory.objects.create(
            name="Shared Operations",
            code="SHARED-OPS-SEARCH",
        )
        common_file = CommonManualFile.objects.create(
            category=common_category,
            title="Shared GNSS Reference",
            file="common_manuals/shared-gnss.pdf",
        )
        CommonManualPDFPage.objects.create(
            common_file=common_file,
            page_number=4,
            text="NAV GNSS 1 REJECTED BY IR CDU MESSAGE",
        )

        response = self.client.get(
            reverse("manual_search"),
            {
                "aircraft": self.aircraft.pk,
                "q": "nav gnss * rejected by*",
            },
        )

        self.assertEqual(
            {group["aircraft"] for group in response.context["result_groups"]},
            {"A350"},
        )
        self.assertEqual(response.context["common_pages"], [])
        self.assertNotIn(
            "Common",
            {group["label"] for group in response.context["manual_type_groups"]},
        )

    def test_empty_other_folder_is_not_available_in_search(self):
        category, _ = OtherManualCategory.objects.get_or_create(
            aircraft=self.aircraft,
            name="OTHER",
            manual_type="OTHER",
        )
        OtherManualFolder.objects.create(
            category=category,
            path="B747 documents",
        )

        response = self.client.get(
            reverse("manual_search"),
            {"aircraft": self.aircraft.pk},
        )

        self.assertNotIn(
            "OTHER",
            {option["value"] for option in response.context["manual_type_options"]},
        )
        self.assertNotIn(
            "Other",
            {group["label"] for group in response.context["manual_type_groups"]},
        )

    def test_other_manual_is_available_and_searchable_for_aircraft(self):
        other_aircraft = Aircraft.objects.create(name="B737", maker="BOEING")
        other_definition = ManualType.objects.get(code="OTHER")
        other_definition.aircraft.set([other_aircraft])

        category, _ = OtherManualCategory.objects.get_or_create(
            aircraft=self.aircraft,
            name="OTHER",
            manual_type="OTHER",
        )
        other_file = OtherManualFile.objects.create(
            category=category,
            title="Hydraulic Procedure",
            file="manuals/other/hydraulic-procedure.pdf",
        )
        OtherManualPDFPage.objects.create(
            other_file=other_file,
            page_number=3,
            text="HYDRAULIC PUMP PRESSURE CHECK",
        )

        response = self.client.get(
            reverse("manual_search"),
            {
                "aircraft": self.aircraft.pk,
                "manual_type": "OTHER",
                "q": "hydraulic pump pressure",
            },
        )

        options = response.context["manual_type_options"]
        self.assertIn("OTHER", {option["value"] for option in options})
        other_group = next(
            group
            for group in response.context["manual_type_groups"]
            if group["label"] == "Other"
        )
        self.assertEqual(other_group["options"][0]["value"], "OTHER")
        self.assertEqual(len(response.context["result_groups"]), 1)
        self.assertEqual(
            response.context["result_groups"][0]["manual"],
            "OTHER",
        )

    def test_manual_search_filters_wdm_package_content(self):
        package = ManualPackage.objects.create(
            aircraft=self.aircraft,
            manual_type="WDM",
            zip_file="manual_packages/a350-wdm.zip",
            processed=True,
        )
        chapter = ManualChapter.objects.create(
            package=package,
            task="WDM 20-10-00",
            title="Wiring Diagram",
            pdf_relative_path="wdm-20-10-00.pdf",
        )
        ManualPDFPage.objects.create(
            chapter=chapter,
            page_number=7,
            text="WIRE ROUTING CONNECTOR IDENTIFICATION",
        )

        response = self.client.get(
            reverse("manual_search"),
            {
                "aircraft": self.aircraft.pk,
                "manual_type": "WDM",
                "q": "connector identification",
            },
        )

        groups = response.context["result_groups"]
        self.assertEqual(response.context["selected_manual_types"], ["WDM"])
        self.assertEqual(len(groups), 1)
        self.assertEqual(groups[0]["manual"], "WDM")

    def test_manual_search_single_manual_type_excludes_unselected_types(self):
        cdl = ManualFile.objects.create(
            aircraft=self.aircraft,
            manual_type="CDL",
            file="manuals/a350-cdl.pdf",
        )
        ManualFilePDFPage.objects.create(
            manual_file=cdl,
            page_number=42,
            text="NAV GNSS 1 REJECTED BY IR CDU MESSAGE",
        )

        response = self.client.get(
            reverse("manual_search"),
            {
                "aircraft": self.aircraft.pk,
                "manual_type": "MEL",
                "q": "nav gnss * rejected by*",
            },
        )

        groups = response.context["result_groups"]

        self.assertEqual(len(groups), 1)
        self.assertEqual(groups[0]["manual"], "MEL")

    def test_manual_viewer_match_navigation_excludes_table_of_contents(self):
        response = self.client.get(
            reverse("manual_file_pdf_viewer", kwargs={"pk": self.manual.pk}),
            {
                "page": 379,
                "q": "nav gnss * rejected by*",
                "from_search_page": 1,
            },
        )

        self.assertEqual(response.context["match_count"], 1)
        self.assertEqual(response.context["matching_pages_json"], "[379]")
        self.assertContains(response, "data-viewer-result-controls", count=1)
        self.assertContains(response, "data-mobile-viewer-results", count=1)

    def test_manual_viewer_contains_search_uses_result_page_count(self):
        response = self.client.get(
            reverse("manual_file_pdf_viewer", kwargs={"pk": self.manual.pk}),
            {
                "page": 379,
                "q": "NAV GNSS 1(2)(1+2) REJECTED BY IRs",
                "from_search_page": 1,
            },
        )

        self.assertEqual(response.context["match_count"], 1)
        self.assertEqual(response.context["matching_pages_json"], "[379]")


class ManualPackageViewerMatchCountTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(
            username="packageuser",
            password="testpass123",
        )
        self.aircraft = Aircraft.objects.create(name="B777", maker="BOEING")
        self.package = ManualPackage.objects.create(
            aircraft=self.aircraft,
            manual_type="FIM",
            zip_file="manual_packages/fim.zip",
        )
        self.index_chapter = ManualChapter.objects.create(
            package=self.package,
            task="FM",
            title="Front Matter",
            pdf_relative_path="front-matter.pdf",
        )
        self.content_chapter = ManualChapter.objects.create(
            package=self.package,
            task="21-25",
            title="Air Conditioning",
            pdf_relative_path="21-25.pdf",
        )
        ManualPDFPage.objects.create(
            chapter=self.index_chapter,
            page_number=10,
            text="TABLE OF CONTENTS OIL PRESS SENSORS L",
        )
        ManualPDFPage.objects.create(
            chapter=self.content_chapter,
            page_number=25,
            text="FAULT ISOLATION OIL PRESS SENSORS L",
        )
        self.client.force_login(self.user)

    def test_zip_workspace_and_standalone_chapter_show_type_and_revision(self):
        self.package.revision_no = "108"
        self.package.save(update_fields=["revision_no"])
        workspace = self.client.get(
            reverse("manual_chapter_list", args=[self.package.pk])
        )
        viewer = self.client.get(
            reverse("manual_chapter_pdf_viewer", args=[self.content_chapter.pk])
        )

        self.assertContains(
            workspace, '<span class="manual-workspace-heading-type">FIM</span>'
        )
        self.assertContains(
            workspace, '<span class="manual-workspace-revision">Rev 108</span>'
        )
        self.assertContains(viewer, '<span class="viewer-manual-type">FIM</span>')
        self.assertContains(viewer, '<span class="viewer-revision-no">Rev 108</span>')
        self.assertContains(viewer, "/ 21-25")

    def test_package_viewer_uses_manual_search_result_page_count(self):
        search_response = self.client.get(
            reverse("manual_search"),
            {
                "aircraft": self.aircraft.pk,
                "q": "oil press sensors l",
            },
        )
        viewer_response = self.client.get(
            reverse(
                "manual_chapter_pdf_viewer",
                kwargs={"pk": self.content_chapter.pk},
            ),
            {
                "page": 25,
                "q": "oil press sensors l",
                "from_search_page": 1,
            },
        )

        groups = search_response.context["result_groups"]
        self.assertEqual(groups[0]["match_count"], 1)
        self.assertEqual(viewer_response.context["match_count"], 1)
        self.assertContains(viewer_response, 'id="viewer-search-input"', count=1)
        self.assertContains(viewer_response, 'id="mobile-pdf-search-panel"')
        self.assertContains(viewer_response, 'id="server-match-count"')
        self.assertContains(viewer_response, ">Prev Match</button>")
        self.assertContains(viewer_response, "1 / 1")
        self.assertContains(viewer_response, ">Next Match</button>")
        self.assertContains(viewer_response, "data-viewer-result-controls")
        self.assertContains(
            viewer_response,
            "manual_pdf_viewer.css?v=",
        )

    def test_package_viewer_shows_page_navigation_without_search_query(self):
        response = self.client.get(
            reverse(
                "manual_chapter_pdf_viewer",
                kwargs={"pk": self.content_chapter.pk},
            )
        )

        self.assertContains(response, 'id="viewer-search-prev"')
        self.assertContains(response, ">Prev</button>")
        self.assertContains(response, "1 / -")
        self.assertContains(response, ">Next</button>")
        self.assertContains(response, "data-page-navigation")
        self.assertNotContains(response, 'id="prev-page"')
        self.assertNotContains(response, 'id="next-page"')
        self.assertNotContains(response, "Prev Match")

    def test_chapter_list_starts_without_selected_viewer(self):
        response = self.client.get(
            reverse(
                "manual_chapter_list",
                kwargs={"package_pk": self.package.pk},
            ),
            {"q": "oil press sensors l"},
        )

        self.assertEqual(response.context["initial_viewer_url"], "")
        self.assertIsNone(response.context["initial_chapter"])
        self.assertEqual(len(response.context["matching_chapters"]), 1)
        self.assertContains(response, "app_responsive.css?v=20261217-viewport")
        self.assertContains(response, 'data-mobile-viewer-pane="contents"')
        self.assertContains(response, 'aria-controls="workspace-contents"')
        self.assertContains(response, 'aria-pressed="false" disabled')
        self.assertContains(response, 'class="mobile-bottom-nav mobile-viewer-nav"')
        self.assertContains(response, "mobile_viewer_nav.css?v=20261217-viewport")
        self.assertContains(response, 'data-mobile-viewer-search-toggle')
        self.assertContains(response, 'aria-controls="mobile-workspace-search-panel"')
        self.assertContains(response, 'id="mobile-workspace-search-panel"')
        self.assertContains(response, 'class="manual-workspace-search"', count=1)
        menu = response.content.decode().split('data-mobile-viewer-menu hidden>', 1)[1].split("</nav>", 1)[0]
        for name in ("home", "manual_home", "manual_search", "dispatch_search", "calculator"):
            self.assertIn(f'href="{reverse(name)}"', menu)

    def test_chapter_list_search_results_expose_valid_pk_for_viewer_links(self):
        response = self.client.get(
            reverse(
                "manual_chapter_list",
                kwargs={"package_pk": self.package.pk},
            ),
            {"q": "oil press sensors l"},
        )

        self.assertTrue(response.context["matching_chapters"])
        self.assertContains(response, 'class="manual-workspace-chapter-entry"')
        for item in response.context["matching_chapters"]:
            self.assertTrue(item.get("pk"))
            self.assertIsNotNone(item.get("pk"))

    def test_chapter_list_renders_regular_chapter_links_without_chapter_id(self):
        response = self.client.get(
            reverse(
                "manual_chapter_list",
                kwargs={"package_pk": self.package.pk},
            )
        )

        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.context["chapter_bookmarks"])
        self.assertContains(response, 'class="manual-workspace-chapter-entry"')
        self.assertTemplateUsed(response, "manuals/includes/zip_chapter_row.html")
        self.assertContains(response, '<strong>21-25</strong>', html=True)
        self.assertContains(response, '<small title="Air Conditioning">Air Conditioning</small>', html=True)

    def test_chapter_list_keeps_zero_section_inside_ipc_group(self):
        self.package.manual_type = "IPC"
        self.package.save(update_fields=["manual_type"])

        front_matter = ManualChapter.objects.create(
            package=self.package,
            task="21-fm___116",
            title="CHAPTER 21, FRONT MATTER",
            pdf_relative_path="21-fm.pdf",
        )
        zero_section = ManualChapter.objects.create(
            package=self.package,
            task="21-00___116",
            title="General",
            pdf_relative_path="21-00.pdf",
        )
        ManualChapter.objects.create(
            package=self.package,
            task="21-31___116",
            title="Outflow Valve",
            pdf_relative_path="21-31.pdf",
        )

        response = self.client.get(
            reverse(
                "manual_chapter_list",
                kwargs={"package_pk": self.package.pk},
            )
        )
        ata_21_group = next(
            group
            for group in response.context["chapter_groups"]
            if group["key"] == "21"
        )

        self.assertTrue(ata_21_group["is_group"])
        self.assertIsNone(ata_21_group["parent"])
        self.assertEqual(ata_21_group["items"][0], front_matter)
        self.assertEqual(ata_21_group["items"][1], zero_section)
        self.assertEqual(len(ata_21_group["items"]), 4)

    def test_ipc_group_uses_same_aircraft_amm_chapter_title(self):
        self.package.manual_type = "IPC"
        self.package.save(update_fields=["manual_type"])
        amm_package = ManualPackage.objects.create(
            aircraft=self.aircraft,
            manual_type="AMM",
            zip_file="manual_packages/amm.zip",
        )
        ManualChapter.objects.create(
            package=amm_package,
            task="21___107",
            title="CHAPTER 21 - AIR CONDITIONING",
            pdf_relative_path="21.pdf",
        )
        ipc_section = ManualChapter.objects.create(
            package=self.package,
            task="21-31___116",
            title="SECTION 21-31, PRESSURIZATION",
            pdf_relative_path="21-31.pdf",
        )

        response = self.client.get(
            reverse(
                "manual_chapter_list",
                kwargs={"package_pk": self.package.pk},
            )
        )
        ata_21_group = next(
            group
            for group in response.context["chapter_groups"]
            if group["key"] == "21"
        )

        self.assertEqual(
            ata_21_group["label"],
            "CHAPTER 21 - AIR CONDITIONING",
        )
        self.assertIn(ipc_section, ata_21_group["items"])

    def test_ipc_group_uses_section_title_when_amm_title_is_unavailable(self):
        self.package.manual_type = "IPC"
        self.package.save(update_fields=["manual_type"])
        ipc_section = ManualChapter.objects.create(
            package=self.package,
            task="11-00___001",
            title="SECTION 11-00, PLACARDS AND MARKINGS",
            pdf_relative_path="11-00.pdf",
        )

        response = self.client.get(
            reverse(
                "manual_chapter_list",
                kwargs={"package_pk": self.package.pk},
            )
        )
        ata_11_group = next(
            group
            for group in response.context["chapter_groups"]
            if group["key"] == "11"
        )

        self.assertEqual(
            ata_11_group["label"],
            "CHAPTER 11 - PLACARDS AND MARKINGS",
        )
        self.assertIn(ipc_section, ata_11_group["items"])

    def test_chapter_list_groups_ipc_tasks_by_ata_section_and_earliest_subsection(self):
        self.package.manual_type = "IPC"
        self.package.save(update_fields=["manual_type"])

        ManualChapter.objects.create(
            package=self.package,
            task="22-32___116",
            title="Hydraulics",
            pdf_relative_path="22-32.pdf",
        )
        representative = ManualChapter.objects.create(
            package=self.package,
            task="22-31___116",
            title="Fuel",
            pdf_relative_path="22-31.pdf",
        )
        ManualChapter.objects.create(
            package=self.package,
            task="22-33___116",
            title="Pneumatics",
            pdf_relative_path="22-33.pdf",
        )

        response = self.client.get(
            reverse(
                "manual_chapter_list",
                kwargs={"package_pk": self.package.pk},
            )
        )

        ata_22_group = next(
            group
            for group in response.context["chapter_groups"]
            if group["key"] == "22"
        )

        self.assertTrue(ata_22_group["is_group"])
        self.assertIsNone(ata_22_group["parent"])
        self.assertEqual(ata_22_group["items"][0], representative)
        self.assertEqual(len(ata_22_group["items"]), 3)
        self.assertContains(response, 'class="manual-workspace-chapter manual-workspace-chapter-group-header"')
        self.assertTemplateUsed(response, "manuals/includes/zip_chapter_row.html")
        self.assertContains(response, '<strong>22-31___116</strong>', html=True)
        self.assertContains(response, '<small title="Fuel">Fuel</small>', html=True)
        self.assertContains(response, 'data-chapter-group-toggle', count=2)
        self.assertContains(response, "list.css?v=20261217-viewport")
        self.assertContains(response, "manual_chapter_workspace.js?v=20261217-viewport")

    def test_chapter_list_keeps_non_ipc_hyphen_task_direct(self):
        response = self.client.get(
            reverse(
                "manual_chapter_list",
                kwargs={"package_pk": self.package.pk},
            )
        )

        content_entry = next(
            entry
            for entry in response.context["chapter_groups"]
            if entry["item"] == self.content_chapter
        )

        self.assertFalse(content_entry["is_group"])

    def test_ipc_search_group_renders_section_viewer_links(self):
        self.package.manual_type = "IPC"
        self.package.save(update_fields=["manual_type"])
        zero_section = ManualChapter.objects.create(
            package=self.package,
            task="21-00___116",
            title="General",
            pdf_relative_path="21-00.pdf",
        )
        detail_section = ManualChapter.objects.create(
            package=self.package,
            task="21-31___116",
            title="Outflow Valve",
            pdf_relative_path="21-31.pdf",
        )
        ManualPDFPage.objects.create(
            chapter=zero_section,
            page_number=3,
            text="IPC GROUP SEARCH",
        )
        ManualPDFPage.objects.create(
            chapter=detail_section,
            page_number=8,
            text="IPC GROUP SEARCH",
        )

        response = self.client.get(
            reverse(
                "manual_chapter_list",
                kwargs={"package_pk": self.package.pk},
            ),
            {"q": "ipc group search"},
        )

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'class="manual-workspace-chapter manual-workspace-chapter-group-header"')
        self.assertTemplateUsed(response, "manuals/includes/zip_chapter_row.html")
        self.assertContains(response, '<strong>21-31___116</strong>', html=True)
        self.assertContains(response, 'data-first-match-page="8"')
        self.assertContains(
            response,
            reverse("manual_chapter_pdf_viewer", kwargs={"pk": zero_section.pk}),
        )
        self.assertContains(
            response,
            reverse("manual_chapter_pdf_viewer", kwargs={"pk": detail_section.pk}),
        )

    def test_chapter_list_keeps_non_section_task_without_parent(self):
        direct_chapter = ManualChapter.objects.create(
            package=self.package,
            task="06___107",
            title="Dimensions and Areas",
            pdf_relative_path="06.pdf",
        )

        response = self.client.get(
            reverse(
                "manual_chapter_list",
                kwargs={"package_pk": self.package.pk},
            )
        )
        direct_entry = next(
            entry
            for entry in response.context["chapter_groups"]
            if not entry["is_group"] and entry["item"] == direct_chapter
        )

        self.assertFalse(direct_entry["is_group"])

    def test_chapter_list_restores_requested_embedded_viewer(self):
        response = self.client.get(
            reverse(
                "manual_chapter_list",
                kwargs={"package_pk": self.package.pk},
            ),
            {
                "chapter": self.content_chapter.pk,
                "page": 25,
            },
        )

        initial_viewer_url = response.context["initial_viewer_url"]

        self.assertIn(
            reverse(
                "manual_chapter_pdf_viewer",
                kwargs={"pk": self.content_chapter.pk},
            ),
            initial_viewer_url,
        )
        self.assertIn("embedded=1", initial_viewer_url)
        self.assertIn("page=25", initial_viewer_url)
        self.assertContains(response, 'data-mobile-viewer-pane="viewer"')
        self.assertNotContains(response, 'aria-pressed="false" disabled')

    def test_chapter_viewer_preserves_embedded_mode(self):
        response = self.client.get(
            reverse(
                "manual_chapter_pdf_viewer",
                kwargs={"pk": self.content_chapter.pk},
            ),
            {
                "page": 25,
                "q": "oil press sensors l",
                "scope": "chapter",
                "embedded": 1,
            },
        )

        self.assertTrue(response.context["embedded"])
        self.assertNotContains(response, "data-mobile-viewer-nav")
        self.assertNotContains(response, "data-mobile-viewer-panel")
        self.assertNotContains(response, "data-mobile-viewer-search-toggle")
        self.assertContains(response, 'id="mobile-pdf-search-panel"')
        self.assertContains(response, 'id="viewer-search-input"', count=1)
        self.assertContains(
            response,
            'data-viewer-match-direction="prev"',
            count=1,
        )
        self.assertContains(
            response,
            'data-viewer-match-direction="next"',
            count=1,
        )
        self.assertContains(
            response,
            'data-viewer-match-direction="prev"\n                            hidden',
        )
        self.assertContains(
            response,
            'data-viewer-match-direction="next"\n                            hidden',
        )
        self.assertContains(response, "mobile_viewer_nav.css?v=")
        self.assertContains(response, 'id="mobile-prev-page"', count=1)
        self.assertContains(response, 'id="mobile-next-page"', count=1)
        self.assertContains(response, '<span id="mobile-page-current"> 25 </span>')
        self.assertEqual(response.headers["X-Frame-Options"], "SAMEORIGIN")
        self.assertIn("embedded=1", response.context["package_chapters_json"])

    def test_direct_zip_chapter_has_shared_mobile_search_and_page_controls(self):
        response = self.client.get(
            reverse("manual_chapter_pdf_viewer", args=[self.content_chapter.pk]),
            {"embedded": 1},
        )

        self.assertContains(response, "manual_pdf_viewer.css?v=20261217-viewport")
        self.assertContains(response, 'id="viewer-search-input"', count=1)
        self.assertContains(response, 'id="mobile-pdf-search-panel"')
        self.assertContains(response, 'id="mobile-prev-page"', count=1)
        self.assertContains(response, 'id="mobile-next-page"', count=1)


class CommonManualCategoryFormTests(TestCase):
    def test_category_form_accepts_rendered_fields_only(self):
        form = CommonManualCategoryForm(
            data={
                "name": "Flight Deck",
                "description": "Common flight deck manuals",
            }
        )

        self.assertTrue(form.is_valid(), form.errors)

        category = form.save()

        self.assertEqual(category.name, "Flight Deck")
        self.assertEqual(category.code, "FLIGHT_DECK")
        self.assertEqual(category.order, 0)

    def test_category_form_generates_unique_code_suffix(self):
        CommonManualCategory.objects.create(
            name="Flight Deck",
            code="FLIGHT_DECK",
        )

        form = CommonManualCategoryForm(
            data={
                "name": "Flight Deck",
                "description": "Duplicate name",
            }
        )

        self.assertTrue(form.is_valid(), form.errors)

        category = form.save()

        self.assertEqual(category.code, "FLIGHT_DECK_2")


class ManualRevisionTests(TestCase):
    def setUp(self):
        self.aircraft = Aircraft.objects.create(name="B747", maker="BOEING")

    def test_manual_file_prefers_manually_entered_revision(self):
        manual = ManualFile.objects.create(
            aircraft=self.aircraft,
            manual_type="MEL",
            file="manuals/B747_MEL_R10_01JAN2026.pdf",
            revision_no="R11",
            revision_date_text="15 FEB 2026",
        )

        self.assertEqual(manual.display_revision_no, "R11")
        self.assertEqual(manual.display_revision_date_text, "15 FEB 2026")

    def test_package_revision_is_inherited_by_each_chapter(self):
        package = ManualPackage.objects.create(
            aircraft=self.aircraft,
            manual_type="AMM",
            zip_file="manual_packages/B747_AMM_R20_05MAY2026.zip",
            revision_no="R21",
            revision_date_text="10 JUN 2026",
        )
        chapter = ManualChapter.objects.create(
            package=package,
            task="21-00",
            title="Air Conditioning",
            pdf_relative_path="21/21-00.pdf",
        )

        self.assertEqual(chapter.display_revision_no, "R21")
        self.assertEqual(chapter.display_revision_date_text, "10 JUN 2026")

    def test_package_reindex_preserves_manually_entered_revision(self):
        package = ManualPackage.objects.create(
            aircraft=self.aircraft,
            manual_type="FIM",
            zip_file="manual_packages/B747_FIM_R30_01JUL2026.zip",
            revision_no="R31",
            revision_date_text="05 AUG 2026",
        )

        save_package_revision_info(package, index_html_path=None)
        package.refresh_from_db()

        self.assertEqual(package.revision_no, "R31")
        self.assertEqual(package.revision_date_text, "05 AUG 2026")

    def test_package_uses_filename_when_revision_is_blank(self):
        package = ManualPackage.objects.create(
            aircraft=self.aircraft,
            manual_type="IPC",
            zip_file="manual_packages/B747_IPC_R40_05AUG2026.zip",
        )

        save_package_revision_info(package, index_html_path=None)
        package.refresh_from_db()

        self.assertEqual(package.revision_no, "R40")
        self.assertEqual(package.revision_date_text, "05AUG2026")


class CommonManualFileDeleteViewTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(
            username="commonuser",
            password="testpass123",
            is_staff=True,
        )
        self.category = CommonManualCategory.objects.create(
            name="Flight Deck",
            code="FLIGHT_DECK",
        )
        self.common_file = CommonManualFile.objects.create(
            category=self.category,
            title="Checklist",
            file=SimpleUploadedFile(
                "checklist.pdf",
                b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF",
                content_type="application/pdf",
            ),
        )

    def test_delete_page_is_accessible_for_common_manual_file(self):
        self.client.login(username="commonuser", password="testpass123")

        response = self.client.get(
            reverse(
                "common_manual_file_delete",
                kwargs={"pk": self.common_file.pk},
            )
        )

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "Checklist")
        self.assertContains(
            response,
            reverse(
                "common_manual_category_detail",
                kwargs={"pk": self.category.pk},
            ),
        )


@override_settings(REINDEX_INLINE=False)
class UploadedAtRefreshTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_superuser(
            username="uploadadmin",
            password="testpass123",
            email="upload@example.com",
        )
        self.aircraft = Aircraft.objects.create(name="B777", maker="BOEING")
        self.category = CommonManualCategory.objects.create(
            name="Common",
            code="COMMON",
        )
        self.client.force_login(self.user)
        self.old_uploaded_at = timezone.now() - timedelta(days=7)

    @staticmethod
    def pdf_file(name):
        return SimpleUploadedFile(
            name,
            b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF",
            content_type="application/pdf",
        )

    def test_manual_pdf_reupload_refreshes_uploaded_at(self):
        manual = ManualFile.objects.create(
            aircraft=self.aircraft,
            manual_type="MEL",
            file=self.pdf_file("old-mel.pdf"),
        )
        ManualFile.objects.filter(pk=manual.pk).update(uploaded_at=self.old_uploaded_at)

        response = self.client.post(
            reverse("manual_file_update", kwargs={"pk": manual.pk}),
            {
                "aircraft": self.aircraft.pk,
                "manual_type": "MEL",
                "description": "Re-uploaded",
                "revision_no": "",
                "revision_date_text": "",
                "file": self.pdf_file("new-mel.pdf"),
            },
        )

        manual.refresh_from_db()
        self.assertEqual(response.status_code, 302)
        self.assertGreater(manual.uploaded_at, self.old_uploaded_at)

    def test_package_reupload_refreshes_uploaded_at(self):
        package = ManualPackage.objects.create(
            aircraft=self.aircraft,
            manual_type="AMM",
            zip_file=SimpleUploadedFile(
                "old-amm.zip",
                b"old zip",
                content_type="application/zip",
            ),
        )
        ManualPackage.objects.filter(pk=package.pk).update(
            uploaded_at=self.old_uploaded_at
        )

        response = self.client.post(
            reverse(
                "manual_package_reupload",
                kwargs={"package_pk": package.pk},
            ),
            {
                "aircraft": self.aircraft.pk,
                "manual_type": "AMM",
                "revision_no": "",
                "revision_date_text": "",
                "zip_file": SimpleUploadedFile(
                    "new-amm.zip",
                    b"new zip",
                    content_type="application/zip",
                ),
            },
        )

        package.refresh_from_db()
        self.assertEqual(response.status_code, 302)
        self.assertGreater(package.uploaded_at, self.old_uploaded_at)

    def test_common_manual_file_edit_refreshes_uploaded_at(self):
        common_file = CommonManualFile.objects.create(
            category=self.category,
            title="Common Manual",
            file=self.pdf_file("old-common.pdf"),
        )
        CommonManualFile.objects.filter(pk=common_file.pk).update(
            uploaded_at=self.old_uploaded_at
        )

        response = self.client.post(
            reverse("common_manual_file_update", kwargs={"pk": common_file.pk}),
            {
                "category": self.category.pk,
                "title": "Common Manual",
                "description": "Updated file",
                "revision_no": "",
                "revision_date_text": "",
                "file": self.pdf_file("new-common.pdf"),
            },
        )

        common_file.refresh_from_db()
        self.assertEqual(response.status_code, 302)
        self.assertGreater(common_file.uploaded_at, self.old_uploaded_at)

    def test_common_manual_metadata_edit_keeps_uploaded_at(self):
        common_file = CommonManualFile.objects.create(
            category=self.category,
            title="Common Manual",
            file=self.pdf_file("common.pdf"),
        )
        CommonManualFile.objects.filter(pk=common_file.pk).update(
            uploaded_at=self.old_uploaded_at
        )

        response = self.client.post(
            reverse("common_manual_file_update", kwargs={"pk": common_file.pk}),
            {
                "category": self.category.pk,
                "title": "Renamed Common Manual",
                "description": "Metadata only",
                "revision_no": "",
                "revision_date_text": "",
            },
        )

        common_file.refresh_from_db()
        self.assertEqual(response.status_code, 302)
        self.assertEqual(common_file.uploaded_at, self.old_uploaded_at)
